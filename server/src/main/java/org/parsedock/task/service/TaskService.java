package org.parsedock.task.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.parsedock.file.entity.SourceFileEntity;
import org.parsedock.file.mapper.SourceFileMapper;
import org.parsedock.file.service.FileService;
import org.parsedock.governance.ReadinessGuard;
import org.parsedock.integration.AgentClient;
import org.parsedock.security.AccessLevel;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.dto.CreateTaskRequest;
import org.parsedock.task.dto.ReparseRequest;
import org.parsedock.task.dto.RunResponse;
import org.parsedock.task.dto.TaskArchiveResponse;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ParseTaskEntity;
import org.parsedock.task.entity.RunPolicyEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.parsedock.task.mapper.ParseTaskMapper;
import org.parsedock.task.mapper.RunPolicyMapper;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import javax.sql.DataSource;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@Profile("!mock")
public class TaskService {

    private static final Set<String> RUN_STATUSES = Set.of(
        "QUEUED", "RUNNING", "DONE", "WARNED", "FAILED"
    );
    private static final Set<String> RUN_ROUTES = Set.of(
        "AUTO", "TEXT", "OCR", "MIXED", "NATIVE"
    );

    private final ParseTaskMapper parseTaskMapper;
    private final ParseJobMapper parseJobMapper;
    private final RunPolicyMapper runPolicyMapper;
    private final SourceFileMapper sourceFileMapper;
    private final FileService fileService;
    private final ReadinessGuard readinessGuard;
    private final ObjectMapper objectMapper;
    private final NamedParameterJdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final ObjectProvider<AgentClient> agentClientProvider;
    private final String parserVersion;

    public TaskService(
        ParseTaskMapper parseTaskMapper,
        ParseJobMapper parseJobMapper,
        RunPolicyMapper runPolicyMapper,
        SourceFileMapper sourceFileMapper,
        FileService fileService,
        ReadinessGuard readinessGuard,
        ObjectMapper objectMapper,
        DataSource dataSource,
        PlatformTransactionManager transactionManager,
        ObjectProvider<AgentClient> agentClientProvider,
        @Value("${PARSER_VER:1}") String parserVersion
    ) {
        this.parseTaskMapper = parseTaskMapper;
        this.parseJobMapper = parseJobMapper;
        this.runPolicyMapper = runPolicyMapper;
        this.sourceFileMapper = sourceFileMapper;
        this.fileService = fileService;
        this.readinessGuard = readinessGuard;
        this.objectMapper = objectMapper;
        this.jdbcTemplate = new NamedParameterJdbcTemplate(dataSource);
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.agentClientProvider = agentClientProvider;
        this.parserVersion = parserVersion == null || parserVersion.isBlank()
            ? "1"
            : parserVersion;
    }

    public CreateResult createTask(
        String ownerId,
        String requestNo,
        CreateTaskRequest request
    ) {
        SourceFileEntity file = requireOwnedFile(
            ownerId,
            parseRequiredLong(request.fileId(), "file_id")
        );
        String route = request.config().route();
        byte[] inputHash = inputHash(
            "CREATE_TASK",
            ownerId,
            file.getFileId().toString(),
            null,
            request.schemaVer(),
            route,
            HexFormat.of().formatHex(file.getSha256())
        );

        ParseJobEntity existing = findJobByRequestNo(requestNo);
        if (existing != null) {
            return replayOrConflict(existing, inputHash, requestNo);
        }

        readinessGuard.requireReady();
        requireFileActive(file);

        try {
            CreateResult result = transactionTemplate.execute(status -> {
                ParseJobEntity raced = findJobByRequestNo(requestNo);
                if (raced != null) {
                    return replayOrConflict(raced, inputHash, requestNo);
                }

                SourceFileEntity currentFile =
                    requireOwnedFile(ownerId, file.getFileId());
                requireFileActive(currentFile);

                RunPolicyEntity policy = requireLatestPolicy();
                ParseTaskEntity task = new ParseTaskEntity();
                task.setFileId(currentFile.getFileId());
                parseTaskMapper.insert(task);

                ParseJobEntity job = buildJob(
                    task.getTaskId(),
                    currentFile.getFileId(),
                    requestNo,
                    policy.getPolicyId(),
                    request.schemaVer(),
                    route,
                    inputHash,
                    parserVersion
                );
                parseJobMapper.insert(job);

                return new CreateResult(
                    toRunResponse(job, false, null),
                    true
                );
            });

            if (result == null) {
                throw new IllegalStateException("Task transaction returned null");
            }
            return result;
        } catch (DuplicateKeyException ex) {
            ParseJobEntity raced = findJobByRequestNo(requestNo);
            if (raced != null) {
                return replayOrConflict(raced, inputHash, requestNo);
            }
            throw new ApiException(
                HttpStatus.CONFLICT,
                "IDEMPOTENCY_CONFLICT",
                "相同幂等键对应的请求参数不一致",
                false,
                requestNo
            );
        }
    }

    public CreateResult parseOneStep(
        String ownerId,
        String requestNo,
        MultipartFile multipartFile,
        String schemaVer,
        String route
    ) {
        validateRoute(route);

        String fileSha256 = multipartSha256(multipartFile);
        byte[] inputHash = inputHash(
            "ONE_STEP_PARSE",
            ownerId,
            "-",
            "-",
            schemaVer,
            route,
            fileSha256
        );

        ParseJobEntity existing = findJobByRequestNo(requestNo);
        if (existing != null) {
            return replayOrConflict(existing, inputHash, requestNo);
        }

        SourceFileEntity uploaded =
            fileService.uploadEntity(ownerId, multipartFile);

        try {
            CreateResult result = transactionTemplate.execute(status -> {
                ParseJobEntity raced = findJobByRequestNo(requestNo);
                if (raced != null) {
                    return replayOrConflict(raced, inputHash, requestNo);
                }

                SourceFileEntity currentFile =
                    requireOwnedFile(ownerId, uploaded.getFileId());
                requireFileActive(currentFile);

                RunPolicyEntity policy = requireLatestPolicy();
                ParseTaskEntity task = new ParseTaskEntity();
                task.setFileId(currentFile.getFileId());
                parseTaskMapper.insert(task);

                ParseJobEntity job = buildJob(
                    task.getTaskId(),
                    currentFile.getFileId(),
                    requestNo,
                    policy.getPolicyId(),
                    schemaVer,
                    route,
                    inputHash,
                    parserVersion
                );
                parseJobMapper.insert(job);

                return new CreateResult(
                    toRunResponse(job, false, null),
                    true
                );
            });

            if (result == null) {
                throw new IllegalStateException(
                    "One-step parse transaction returned null"
                );
            }

            if (!result.created()) {
                safeDiscardUploadedFile(ownerId, uploaded.getFileId());
            }
            return result;
        } catch (DuplicateKeyException ex) {
            safeDiscardUploadedFile(ownerId, uploaded.getFileId());

            ParseJobEntity raced = findJobByRequestNo(requestNo);
            if (raced != null) {
                return replayOrConflict(raced, inputHash, requestNo);
            }

            throw new ApiException(
                HttpStatus.CONFLICT,
                "IDEMPOTENCY_CONFLICT",
                "相同幂等键对应的请求参数不一致",
                false,
                requestNo
            );
        } catch (RuntimeException ex) {
            safeDiscardUploadedFile(ownerId, uploaded.getFileId());
            throw ex;
        }
    }

    public CreateResult acceptEvaluationCase(
        String ownerId,
        String requestNo,
        Path sourcePath,
        String route,
        long policyId,
        String parserVer
    ) {
        validateRoute(route);
        String selectedParserVer = parserVer == null
            ? ""
            : parserVer.trim();
        if (selectedParserVer.isEmpty()
            || selectedParserVer.length() > 64) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_REQUEST",
                "parser_ver 无效",
                false
            );
        }
        requirePolicy(policyId);

        String fileSha256 = pathSha256(sourcePath);
        byte[] inputHash = inputHash(
            "EVALUATION_CASE",
            ownerId,
            "-",
            "-",
            "1.0",
            route,
            fileSha256 + "|" + policyId + "|" + selectedParserVer
        );

        ParseJobEntity existing = findJobByRequestNo(requestNo);
        if (existing != null) {
            return replayOrConflict(existing, inputHash, requestNo);
        }

        SourceFileEntity uploaded = fileService.uploadEntity(
            ownerId,
            sourcePath,
            sourcePath.getFileName().toString()
        );
        boolean accepted = false;
        try {
            CreateResult result = transactionTemplate.execute(status -> {
                ParseJobEntity raced = findJobByRequestNo(requestNo);
                if (raced != null) {
                    return replayOrConflict(raced, inputHash, requestNo);
                }

                SourceFileEntity currentFile =
                    requireOwnedFile(ownerId, uploaded.getFileId());
                requireFileActive(currentFile);

                ParseTaskEntity task = new ParseTaskEntity();
                task.setFileId(currentFile.getFileId());
                parseTaskMapper.insert(task);

                ParseJobEntity job = buildJob(
                    task.getTaskId(),
                    currentFile.getFileId(),
                    requestNo,
                    policyId,
                    "1.0",
                    route,
                    inputHash,
                    selectedParserVer
                );
                parseJobMapper.insert(job);

                return new CreateResult(
                    toRunResponse(job, false, null),
                    true
                );
            });
            if (result == null) {
                throw new IllegalStateException(
                    "Evaluation case transaction returned null"
                );
            }
            accepted = result.created();
            if (!accepted) {
                safeDiscardUploadedFile(ownerId, uploaded.getFileId());
            }
            return result;
        } catch (DuplicateKeyException ex) {
            safeDiscardUploadedFile(ownerId, uploaded.getFileId());
            ParseJobEntity raced = findJobByRequestNo(requestNo);
            if (raced != null) {
                return replayOrConflict(raced, inputHash, requestNo);
            }
            throw new ApiException(
                HttpStatus.CONFLICT,
                "IDEMPOTENCY_CONFLICT",
                "相同评测样例请求参数不一致",
                false,
                requestNo
            );
        } catch (RuntimeException ex) {
            if (!accepted) {
                safeDiscardUploadedFile(ownerId, uploaded.getFileId());
            }
            throw ex;
        }
    }

    public CreateResult reparse(
        String ownerId,
        long taskId,
        String requestNo,
        ReparseRequest request
    ) {
        OwnedTask ownedTask = requireOwnedTask(ownerId, taskId);
        SourceFileEntity file = ownedTask.file();

        String route = request.config().route();
        byte[] inputHash = inputHash(
            "REPARSE",
            ownerId,
            file.getFileId().toString(),
            String.valueOf(taskId),
            request.schemaVer(),
            route,
            HexFormat.of().formatHex(file.getSha256())
        );

        ParseJobEntity existing = findJobByRequestNo(requestNo);
        if (existing != null) {
            return replayOrConflict(existing, inputHash, requestNo);
        }

        readinessGuard.requireReady();
        requireFileActive(file);

        try {
            CreateResult result = transactionTemplate.execute(status -> {
                ParseJobEntity raced = findJobByRequestNo(requestNo);
                if (raced != null) {
                    return replayOrConflict(raced, inputHash, requestNo);
                }

                OwnedTask currentTask =
                    requireOwnedTask(ownerId, taskId);
                requireFileActive(currentTask.file());

                RunPolicyEntity policy = requireLatestPolicy();
                ParseJobEntity job = buildJob(
                    taskId,
                        currentTask.file().getFileId(),
                    requestNo,
                    policy.getPolicyId(),
                    request.schemaVer(),
                    route,
                    inputHash,
                    parserVersion
                );
                parseJobMapper.insert(job);

                return new CreateResult(
                    toRunResponse(
                        job,
                                currentTask.task().getArchivedAt() != null,
                        null
                    ),
                    true
                );
            });

            if (result == null) {
                throw new IllegalStateException("Reparse transaction returned null");
            }
            return result;
        } catch (DuplicateKeyException ex) {
            ParseJobEntity raced = findJobByRequestNo(requestNo);
            if (raced != null) {
                return replayOrConflict(raced, inputHash, requestNo);
            }
            throw new ApiException(
                HttpStatus.CONFLICT,
                "IDEMPOTENCY_CONFLICT",
                "相同幂等键对应的请求参数不一致",
                false,
                requestNo
            );
        }
    }

    public PageResponse<RunResponse> listTasks(
        String ownerId,
        String status,
        String requestNo,
        String fileId,
        Boolean archived,
        int page,
        int size
    ) {
        validatePagination(page, size);
        validateStatus(status);

        List<SourceFileEntity> ownedFiles =
            sourceFileMapper.selectList(
                Wrappers.<SourceFileEntity>lambdaQuery()
                    .eq(SourceFileEntity::getOwnerId, ownerId)
            );
        if (ownedFiles.isEmpty()) {
            return new PageResponse<>(List.of(), 0);
        }

        Set<Long> ownedFileIds = new HashSet<>();
        for (SourceFileEntity file : ownedFiles) {
            ownedFileIds.add(file.getFileId());
        }

        Long fileIdFilter = null;
        if (fileId != null) {
            fileIdFilter = parseRequiredLong(fileId, "file_id");
            if (!ownedFileIds.contains(fileIdFilter)) {
                return new PageResponse<>(List.of(), 0);
            }
        }

        LambdaQueryWrapper<ParseTaskEntity> taskQuery =
            Wrappers.<ParseTaskEntity>lambdaQuery()
                .in(ParseTaskEntity::getFileId, ownedFileIds);
        if (fileIdFilter != null) {
            taskQuery.eq(ParseTaskEntity::getFileId, fileIdFilter);
        }
        if (archived != null) {
            if (archived) {
                taskQuery.isNotNull(ParseTaskEntity::getArchivedAt);
            } else {
                taskQuery.isNull(ParseTaskEntity::getArchivedAt);
            }
        }

        List<ParseTaskEntity> tasks = parseTaskMapper.selectList(taskQuery);
        if (tasks.isEmpty()) {
            return new PageResponse<>(List.of(), 0);
        }

        List<Long> taskIds = tasks.stream()
            .map(ParseTaskEntity::getTaskId)
            .toList();

        List<ParseJobEntity> jobs = parseJobMapper.selectList(
            Wrappers.<ParseJobEntity>lambdaQuery()
                .in(ParseJobEntity::getTaskId, taskIds)
                .orderByDesc(ParseJobEntity::getCreatedAt)
                .orderByDesc(ParseJobEntity::getJobId)
        );

        Map<Long, ParseJobEntity> latestByTask = new LinkedHashMap<>();
        for (ParseJobEntity job : jobs) {
            latestByTask.putIfAbsent(job.getTaskId(), job);
        }

        List<TaskRunEntry> entries = new ArrayList<>();
        for (ParseTaskEntity task : tasks) {
            ParseJobEntity job = latestByTask.get(task.getTaskId());
            if (job == null) {
                continue;
            }
            if (status != null && !status.equals(job.getStatus())) {
                continue;
            }
            if (requestNo != null
                && !requestNo.equals(job.getRequestNo())) {
                continue;
            }
            entries.add(new TaskRunEntry(task, job));
        }

        entries.sort(this::compareEntries);

        List<TaskRunEntry> pageEntries = pageEntries(entries, page, size);
        Map<Long, Integer> revisions = latestRevisionNumbers(
            pageEntries.stream()
                .map(entry -> entry.job().getJobId())
                .toList()
        );

        List<RunResponse> items = pageEntries.stream()
            .map(entry -> toRunResponse(
                entry.job(),
                entry.task().getArchivedAt() != null,
                revisions.get(entry.job().getJobId())
            ))
            .toList();

        return new PageResponse<>(items, entries.size());
    }

    public PageResponse<RunResponse> history(
        String ownerId,
        long taskId,
        String status,
        String requestNo,
        String fileId,
        Boolean archived,
        int page,
        int size
    ) {
        validatePagination(page, size);
        validateStatus(status);

        OwnedTask ownedTask = requireOwnedTask(ownerId, taskId);
        boolean taskArchived = ownedTask.task().getArchivedAt() != null;

        if (archived != null && archived != taskArchived) {
            return new PageResponse<>(List.of(), 0);
        }
        if (fileId != null) {
            long filterFileId = parseRequiredLong(fileId, "file_id");
            if (!ownedTask.task().getFileId().equals(filterFileId)) {
                return new PageResponse<>(List.of(), 0);
            }
        }

        LambdaQueryWrapper<ParseJobEntity> query =
            Wrappers.<ParseJobEntity>lambdaQuery()
                .eq(ParseJobEntity::getTaskId, taskId)
                .orderByDesc(ParseJobEntity::getCreatedAt)
                .orderByDesc(ParseJobEntity::getJobId);

        if (status != null) {
            query.eq(ParseJobEntity::getStatus, status);
        }
        if (requestNo != null) {
            query.eq(ParseJobEntity::getRequestNo, requestNo);
        }

        List<ParseJobEntity> jobs = parseJobMapper.selectList(query);
        List<ParseJobEntity> pageJobs = pageItems(jobs, page, size);
        Map<Long, Integer> revisions = latestRevisionNumbers(
            pageJobs.stream()
                .map(ParseJobEntity::getJobId)
                .toList()
        );

        List<RunResponse> items = pageJobs.stream()
            .map(job -> toRunResponse(
                job,
                taskArchived,
                revisions.get(job.getJobId())
            ))
            .toList();

        return new PageResponse<>(items, jobs.size());
    }

    public RunResponse getRun(
        AppUserPrincipal principal,
        String requestNo
    ) {
        ParseJobEntity job = findJobByRequestNo(requestNo);
        if (job == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "RUN_NOT_FOUND",
                "解析运行不存在",
                false,
                requestNo
            );
        }

        SourceFileEntity file = sourceFileMapper.selectById(job.getFileId());
        if (file == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "RUN_NOT_FOUND",
                "解析运行不存在",
                false,
                requestNo
            );
        }
        AccessLevel accessLevel;
        if (principal.userId().equals(file.getOwnerId())) {
            accessLevel = AccessLevel.FULL;
        } else if ("ADMIN".equals(principal.role())) {
            accessLevel = AccessLevel.LOCATION;
        } else {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "RUN_NOT_FOUND",
                "解析运行不存在",
                false,
                requestNo
            );
        }

        ParseTaskEntity task = parseTaskMapper.selectById(job.getTaskId());
        boolean archived = task != null && task.getArchivedAt() != null;

        return toRunResponse(
            job,
            archived,
            latestRevisionNo(job.getJobId()),
            accessLevel
        );
    }

    public RunResponse cancelRun(
        AppUserPrincipal principal,
        String requestNo
    ) {
        String normalizedRequestNo = requestNo == null ? "" : requestNo.trim();
        ParseJobEntity job = findJobByRequestNo(normalizedRequestNo);
        if (job == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "RUN_NOT_FOUND",
                "解析运行不存在",
                false,
                normalizedRequestNo
            );
        }
        SourceFileEntity file = sourceFileMapper.selectById(job.getFileId());
        if (file == null || !principal.userId().equals(file.getOwnerId())) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "RUN_NOT_FOUND",
                "解析运行不存在",
                false,
                normalizedRequestNo
            );
        }

        ParseTaskEntity task = parseTaskMapper.selectById(job.getTaskId());
        boolean archived = task != null && task.getArchivedAt() != null;

        if ("FAILED".equals(job.getStatus()) && "RUN_CANCELLED".equals(job.getErrorCode())) {
            return toRunResponse(
                job,
                archived,
                latestRevisionNo(job.getJobId()),
                AccessLevel.FULL
            );
        }

        LocalDateTime now = LocalDateTime.now(Clock.systemUTC());
        Integer updated = transactionTemplate.execute(status -> parseJobMapper.update(
            null,
            Wrappers.<ParseJobEntity>lambdaUpdate()
                .eq(ParseJobEntity::getJobId, job.getJobId())
                .in(ParseJobEntity::getStatus, List.of("QUEUED", "RUNNING"))
                .set(ParseJobEntity::getStatus, "FAILED")
                .set(ParseJobEntity::getWorkerState, "FAILED")
                .set(ParseJobEntity::getErrorCode, "RUN_CANCELLED")
                .set(ParseJobEntity::getFinishedAt, now)
                .set(ParseJobEntity::getClaimToken, null)
                .set(ParseJobEntity::getLeaseUntil, null)
        ));

        if (updated == null || updated != 1) {
            ParseJobEntity latest = parseJobMapper.selectById(job.getJobId());
            if (latest != null
                && "FAILED".equals(latest.getStatus())
                && "RUN_CANCELLED".equals(latest.getErrorCode())) {
                return toRunResponse(
                    latest,
                    archived,
                    latestRevisionNo(latest.getJobId()),
                    AccessLevel.FULL
                );
            }
            throw new ApiException(
                HttpStatus.CONFLICT,
                "RUN_ALREADY_FINISHED",
                "该解析运行已结束，无法取消",
                false,
                normalizedRequestNo
            );
        }

        AgentClient agentClient = agentClientProvider.getIfAvailable();
        if (agentClient != null) {
            agentClient.cancelRun(normalizedRequestNo);
        }

        ParseJobEntity cancelled = parseJobMapper.selectById(job.getJobId());
        return toRunResponse(
            cancelled != null ? cancelled : job,
            archived,
            latestRevisionNo(job.getJobId()),
            AccessLevel.FULL
        );
    }

    public TaskArchiveResponse setArchived(
        String ownerId,
        long taskId,
        boolean archived
    ) {
        requireOwnedTask(ownerId, taskId);
        LocalDateTime archivedAt = archived
            ? LocalDateTime.now(Clock.systemUTC())
            : null;

        LambdaUpdateWrapper<ParseTaskEntity> update =
            Wrappers.<ParseTaskEntity>lambdaUpdate()
                .eq(ParseTaskEntity::getTaskId, taskId)
                .set(ParseTaskEntity::getArchivedAt, archivedAt);
        int updated = parseTaskMapper.update(null, update);
        if (updated != 1) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "TASK_NOT_FOUND",
                "任务不存在",
                false
            );
        }
        return new TaskArchiveResponse(archived);
    }

    private ParseJobEntity buildJob(
        long taskId,
        long fileId,
        String requestNo,
        long policyId,
        String schemaVer,
        String route,
        byte[] inputHash,
        String selectedParserVer
    ) {
        ParseJobEntity job = new ParseJobEntity();
        job.setTaskId(taskId);
        job.setFileId(fileId);
        job.setRequestNo(requestNo);
        job.setPolicyId(policyId);
        job.setParserVer(selectedParserVer);
        job.setApiVer(schemaVer);
        job.setRouteCode(route);
        job.setStatus("QUEUED");
        job.setProgress(0);
        job.setConfig(writeConfig(route));
        job.setInputHash(inputHash);
        return job;
    }

    private CreateResult replayOrConflict(
        ParseJobEntity existing,
        byte[] expectedHash,
        String requestNo
    ) {
        if (!MessageDigest.isEqual(existing.getInputHash(), expectedHash)) {
            throw new ApiException(
                HttpStatus.CONFLICT,
                "IDEMPOTENCY_CONFLICT",
                "相同幂等键对应的请求参数不一致",
                false,
                requestNo
            );
        }

        ParseTaskEntity task = parseTaskMapper.selectById(existing.getTaskId());
        boolean archived = task != null && task.getArchivedAt() != null;

        return new CreateResult(
            toRunResponse(
                existing,
                archived,
                latestRevisionNo(existing.getJobId())
            ),
            false
        );
    }

    private OwnedTask requireOwnedTask(String ownerId, long taskId) {
        ParseTaskEntity task = parseTaskMapper.selectById(taskId);
        if (task == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "TASK_NOT_FOUND",
                "任务不存在",
                false
            );
        }

        SourceFileEntity file = sourceFileMapper.selectById(task.getFileId());
        if (file == null || !ownerId.equals(file.getOwnerId())) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "TASK_NOT_FOUND",
                "任务不存在",
                false
            );
        }
        return new OwnedTask(task, file);
    }

    private SourceFileEntity requireOwnedFile(String ownerId, long fileId) {
        SourceFileEntity file = sourceFileMapper.selectById(fileId);
        if (file == null || !ownerId.equals(file.getOwnerId())) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "FILE_NOT_FOUND",
                "文件不存在",
                false
            );
        }
        return file;
    }

    private void requireFileActive(SourceFileEntity file) {
        if (file.getArchivedAt() != null) {
            throw new ApiException(
                HttpStatus.CONFLICT,
                "FILE_ARCHIVED",
                "文件已归档，不能发起新的解析",
                false
            );
        }
    }

    private RunPolicyEntity requireLatestPolicy() {
        RunPolicyEntity policy = runPolicyMapper.selectOne(
            Wrappers.<RunPolicyEntity>lambdaQuery()
                .orderByDesc(RunPolicyEntity::getEffectiveAt)
                .orderByDesc(RunPolicyEntity::getPolicyId)
                .last("LIMIT 1")
        );
        if (policy == null) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "RUN_POLICY_UNAVAILABLE",
                "没有可用的运行策略",
                false
            );
        }
        return policy;
    }

    private RunPolicyEntity requirePolicy(long policyId) {
        RunPolicyEntity policy = runPolicyMapper.selectById(policyId);
        if (policy == null) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "POLICY_NOT_AVAILABLE",
                "评测方案锁定的策略不存在",
                false
            );
        }
        return policy;
    }

    private ParseJobEntity findJobByRequestNo(String requestNo) {
        return parseJobMapper.selectOne(
            Wrappers.<ParseJobEntity>lambdaQuery()
                .eq(ParseJobEntity::getRequestNo, requestNo)
                .last("LIMIT 1")
        );
    }

    private String writeConfig(String route) {
        try {
            return objectMapper.writeValueAsString(Map.of("route", route));
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Cannot serialize config", ex);
        }
    }

    private byte[] inputHash(
        String operation,
        String ownerId,
        String fileId,
        String taskId,
        String schemaVer,
        String route,
        String fileSha256
    ) {
        String canonical = String.join(
            "|",
            operation,
            ownerId,
            fileId,
            taskId == null ? "-" : taskId,
            schemaVer,
            route,
            fileSha256
        );
        try {
            return MessageDigest.getInstance("SHA-256")
                .digest(canonical.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private String multipartSha256(MultipartFile multipartFile) {
        if (multipartFile == null
            || multipartFile.isEmpty()
            || multipartFile.getSize() <= 0) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "EMPTY_FILE",
                "上传文件内容为空",
                false
            );
        }

        try (InputStream input = multipartFile.getInputStream()) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "FILE_UNREADABLE",
                "文件内容不可读取",
                false
            );
        }
    }

    private String pathSha256(Path sourcePath) {
        if (sourcePath == null || !Files.isRegularFile(sourcePath)) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "FILE_UNREADABLE",
                "评测样例文件不可读取",
                false
            );
        }
        try (InputStream input = Files.newInputStream(sourcePath)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "FILE_UNREADABLE",
                "评测样例文件不可读取",
                false
            );
        }
    }

    private void validateRoute(String rawRoute) {
        String route = rawRoute == null
            ? ""
            : rawRoute.trim().toUpperCase(java.util.Locale.ROOT);
        if (!RUN_ROUTES.contains(route)) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "VALIDATION_FAILED",
                "config.route 必须是 AUTO、TEXT、OCR、MIXED 或 NATIVE",
                false
            );
        }
    }

    private void safeDiscardUploadedFile(String ownerId, long fileId) {
        try {
            fileService.discardUploadedFile(ownerId, fileId);
        } catch (RuntimeException ignored) {
            // 保留原始业务异常，避免清理失败覆盖真正原因。
        }
    }

    private Map<Long, Integer> latestRevisionNumbers(List<Long> jobIds) {
        Map<Long, Integer> result = new HashMap<>();
        if (jobIds.isEmpty()) {
            return result;
        }

        MapSqlParameterSource params =
            new MapSqlParameterSource("jobIds", jobIds);
        jdbcTemplate.query(
            """
            SELECT job_id, MAX(rev_no) AS rev_no
            FROM result_rev
            WHERE job_id IN (:jobIds)
            GROUP BY job_id
            """,
            params,
            (ResultSetExtractor<Void>) resultSet -> {
                while (resultSet.next()) {
                    result.put(
                        resultSet.getLong("job_id"),
                        resultSet.getInt("rev_no")
                    );
                }
                return null;
            }
        );
        return result;
    }

    private Integer latestRevisionNo(long jobId) {
        return latestRevisionNumbers(List.of(jobId)).get(jobId);
    }

    private RunResponse toRunResponse(
        ParseJobEntity job,
        boolean archived,
        Integer revNo
    ) {
        return toRunResponse(
            job,
            archived,
            revNo,
            AccessLevel.FULL
        );
    }

    private RunResponse toRunResponse(
        ParseJobEntity job,
        boolean archived,
        Integer revNo,
        AccessLevel accessLevel
    ) {
        return new RunResponse(
            job.getRequestNo(),
            String.valueOf(job.getTaskId()),
            String.valueOf(job.getFileId()),
            revNo,
            job.getStatus(),
            job.getProgress(),
            job.getErrorCode(),
            archived,
            accessLevel
        );
    }

    private void validatePagination(int page, int size) {
        if (page < 1 || size < 1 || size > 100) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_PAGINATION",
                "分页参数 page 必须大于等于 1，size 必须在 1 到 100 之间",
                false
            );
        }
    }

    private void validateStatus(String status) {
        if (status != null && !RUN_STATUSES.contains(status)) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_STATUS",
                "运行状态参数无效",
                false
            );
        }
    }

    private long parseRequiredLong(String raw, String fieldName) {
        try {
            long value = Long.parseLong(raw);
            if (value <= 0) {
                throw new NumberFormatException();
            }
            return value;
        } catch (NumberFormatException ex) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_REQUEST",
                fieldName + " 必须是正整数",
                false
            );
        }
    }

    private int compareEntries(TaskRunEntry left, TaskRunEntry right) {
        LocalDateTime leftTime = left.job().getCreatedAt();
        LocalDateTime rightTime = right.job().getCreatedAt();

        int timeCompare;
        if (leftTime == null && rightTime == null) {
            timeCompare = 0;
        } else if (leftTime == null) {
            timeCompare = 1;
        } else if (rightTime == null) {
            timeCompare = -1;
        } else {
            timeCompare = rightTime.compareTo(leftTime);
        }
        if (timeCompare != 0) {
            return timeCompare;
        }
        return Long.compare(right.job().getJobId(), left.job().getJobId());
    }

    private List<TaskRunEntry> pageEntries(
        List<TaskRunEntry> entries,
        int page,
        int size
    ) {
        int fromIndex = (page - 1) * size;
        if (fromIndex >= entries.size()) {
            return List.of();
        }
        int toIndex = Math.min(fromIndex + size, entries.size());
        return entries.subList(fromIndex, toIndex);
    }

    private <T> List<T> pageItems(List<T> items, int page, int size) {
        int fromIndex = (page - 1) * size;
        if (fromIndex >= items.size()) {
            return List.of();
        }
        int toIndex = Math.min(fromIndex + size, items.size());
        return items.subList(fromIndex, toIndex);
    }

    public record CreateResult(
        RunResponse run,
        boolean created
    ) {
    }

    private record OwnedTask(
        ParseTaskEntity task,
        SourceFileEntity file
    ) {
    }

    private record TaskRunEntry(
        ParseTaskEntity task,
        ParseJobEntity job
    ) {
    }
}
