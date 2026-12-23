package org.parsedock.result.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.parsedock.common.error.ApiException;
import org.parsedock.file.entity.SourceFileEntity;
import org.parsedock.file.mapper.SourceFileMapper;
import org.parsedock.result.entity.ResultRevEntity;
import org.parsedock.result.mapper.ResultRevMapper;
import org.parsedock.security.AccessLevel;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
@Profile("!mock")
public class ResultAccessService {

    private final ParseJobMapper parseJobMapper;
    private final SourceFileMapper sourceFileMapper;
    private final ResultRevMapper resultRevMapper;

    public ResultAccessService(
        ParseJobMapper parseJobMapper,
        SourceFileMapper sourceFileMapper,
        ResultRevMapper resultRevMapper
    ) {
        this.parseJobMapper = parseJobMapper;
        this.sourceFileMapper = sourceFileMapper;
        this.resultRevMapper = resultRevMapper;
    }

    public AccessibleRun requireOwner(
        String userId,
        String requestNo
    ) {
        ParseJobEntity job = findRun(requestNo);
        SourceFileEntity file =
            sourceFileMapper.selectById(job.getFileId());
        if (file == null || !userId.equals(file.getOwnerId())) {
            throw runNotFound();
        }
        return new AccessibleRun(job, AccessLevel.FULL);
    }

    public AccessibleRun requireLocationAccess(
        AppUserPrincipal principal,
        String requestNo
    ) {
        ParseJobEntity job = findRun(requestNo);
        SourceFileEntity file =
            sourceFileMapper.selectById(job.getFileId());
        boolean owner = file != null
            && principal.userId().equals(file.getOwnerId());
        boolean admin = "ADMIN".equals(principal.role());
        if (!owner && !admin) {
            throw runNotFound();
        }
        return new AccessibleRun(
            job,
            owner ? AccessLevel.FULL : AccessLevel.LOCATION
        );
    }

    public ResultRevEntity requireRevision(
        long jobId,
        int revNo
    ) {
        if (revNo < 1) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_REQUEST",
                "版本号必须是正整数",
                false
            );
        }
        ResultRevEntity revision = resultRevMapper.selectOne(
            Wrappers.<ResultRevEntity>lambdaQuery()
                .eq(ResultRevEntity::getJobId, jobId)
                .eq(ResultRevEntity::getRevNo, revNo)
                .last("LIMIT 1")
        );
        if (revision == null) {
            throw revisionNotFound();
        }
        return revision;
    }

    public ResultRevEntity latestRevision(long jobId) {
        return resultRevMapper.selectOne(
            Wrappers.<ResultRevEntity>lambdaQuery()
                .eq(ResultRevEntity::getJobId, jobId)
                .orderByDesc(ResultRevEntity::getRevNo)
                .last("LIMIT 1")
        );
    }

    private ParseJobEntity findRun(String requestNo) {
        ParseJobEntity job = parseJobMapper.selectOne(
            Wrappers.<ParseJobEntity>lambdaQuery()
                .eq(ParseJobEntity::getRequestNo, requestNo)
                .last("LIMIT 1")
        );
        if (job == null) {
            throw runNotFound();
        }
        return job;
    }

    private ApiException runNotFound() {
        return new ApiException(
            HttpStatus.NOT_FOUND,
            "RUN_NOT_FOUND",
            "解析运行不存在",
            false
        );
    }

    private ApiException revisionNotFound() {
        return new ApiException(
            HttpStatus.NOT_FOUND,
            "REVISION_NOT_FOUND",
            "解析版本不存在",
            false
        );
    }

    public record AccessibleRun(
        ParseJobEntity job,
        AccessLevel accessLevel
    ) {
    }
}
