package org.parsedock.mock;

import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.parsedock.security.AccessLevel;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicLong;

@Component
@Profile("mock")
public class MockTaskStore {

    private static final Set<String> RUN_STATUSES = Set.of(
        "QUEUED",
        "RUNNING",
        "DONE",
        "WARNED",
        "FAILED"
    );

    private final MockFileStore mockFileStore;
    private final ConcurrentMap<String, StoredTask> tasksById =
        new ConcurrentHashMap<>();
    private final ConcurrentMap<String, TaskRun> runsByRequest =
        new ConcurrentHashMap<>();
    private final AtomicLong taskIdSequence = new AtomicLong(3000);

    public MockTaskStore(MockFileStore mockFileStore) {
        this.mockFileStore = mockFileStore;
    }

    public synchronized CreateTaskResult createTask(
        String ownerId,
        String requestNo,
        CreateTaskRequest request
    ) {
        TaskRun existing = runsByRequest.get(requestNo);
        if (existing != null) {
            if (existing.matches(ownerId, request)) {
                return new CreateTaskResult(existing.run(), false);
            }

            throw new ApiException(
                HttpStatus.CONFLICT,
                "IDEMPOTENCY_CONFLICT",
                "相同幂等键对应的请求参数不一致",
                false,
                requestNo
            );
        }

        mockFileStore.requireOwnedFile(ownerId, request.fileId());

        String taskId = String.valueOf(taskIdSequence.incrementAndGet());
        RunResponse run = new RunResponse(
            requestNo,
            taskId,
            request.fileId(),
            null,
            "QUEUED",
            0,
            null,
            false,
            AccessLevel.FULL
        );

        StoredTask task = new StoredTask(
            taskId,
            ownerId,
            false,
            run
        );
        TaskRun taskRun = new TaskRun(
            ownerId,
            request.fileId(),
            request.schemaVer(),
            request.config().route(),
            run
        );

        tasksById.put(taskId, task);
        runsByRequest.put(requestNo, taskRun);

        return new CreateTaskResult(run, true);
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

        List<RunResponse> items = tasksById.values().stream()
            .filter(task -> task.ownerId().equals(ownerId))
            .filter(task ->
                archived == null
                    || archived.equals(task.archived())
            )
            .filter(task ->
                status == null
                    || status.equals(task.run().status())
            )
            .filter(task ->
                requestNo == null
                    || requestNo.equals(task.run().requestNo())
            )
            .filter(task ->
                fileId == null
                    || fileId.equals(task.run().fileId())
            )
            .sorted(Comparator.comparingLong(
                (StoredTask task) -> Long.parseLong(task.taskId())
            ).reversed())
            .map(StoredTask::run)
            .toList();

        int fromIndex = (page - 1) * size;
        if (fromIndex >= items.size()) {
            return new PageResponse<>(List.of(), items.size());
        }

        int toIndex = Math.min(fromIndex + size, items.size());
        return new PageResponse<>(
            items.subList(fromIndex, toIndex),
            items.size()
        );
    }

    public RunResponse getRun(String ownerId, String requestNo) {
        TaskRun taskRun = runsByRequest.get(requestNo);
        if (taskRun == null || !taskRun.ownerId().equals(ownerId)) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "RUN_NOT_FOUND",
                "解析运行不存在",
                false,
                requestNo
            );
        }
        return taskRun.run();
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

    public record CreateTaskResult(
        RunResponse run,
        boolean created
    ) {
    }

    private record StoredTask(
        String taskId,
        String ownerId,
        boolean archived,
        RunResponse run
    ) {
    }

    private record TaskRun(
        String ownerId,
        String fileId,
        String schemaVer,
        String route,
        RunResponse run
    ) {
        private boolean matches(
            String otherOwnerId,
            CreateTaskRequest request
        ) {
            return ownerId.equals(otherOwnerId)
                && fileId.equals(request.fileId())
                && schemaVer.equals(request.schemaVer())
                && route.equals(request.config().route());
        }
    }
}
