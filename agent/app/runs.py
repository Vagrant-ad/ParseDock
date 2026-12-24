import logging
import os
import re
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest, sha256
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from threading import Lock
from typing import BinaryIO
from zipfile import is_zipfile

from .models import Execution, Internal, Step, Worker

logger = logging.getLogger(__name__)
Report = Callable[[int, Step], None]
Executor = Callable[[Internal, Path, Path, Report], None]
_SAFE_SUFFIX = re.compile(r"^\.[a-z0-9]{1,10}$")


def _safe_source_name(filename: str | None) -> str:
    if not filename:
        return "input"
    suffix = Path(filename).suffix.lower()
    if _SAFE_SUFFIX.fullmatch(suffix):
        return f"input{suffix}"
    return "input"


class Conflict(Exception):
    pass


class UnreadableRun(OSError):
    pass


class RunCancelled(Exception):
    pass


class RunManager:
    def __init__(self, root: Path, execute: Executor | None):
        self.root = root
        self.execute = execute
        self.records: dict[str, Execution] = {}
        self.unreadable: set[Path] = set()
        self.cancelled: set[str] = set()
        self.lock = Lock()
        self.pool = ThreadPoolExecutor(max_workers=1)
        for path in root.glob("*/execution.json"):
            try:
                record = Execution.model_validate_json(path.read_bytes())
                number = record.meta.request_no
                if path.parent != self.directory(number):
                    raise ValueError("运行目录与请求号不匹配")
                if record.worker.state == "RUNNING":
                    record.worker.state = "FAILED"
                    record.worker.error_code = "RUN_INTERRUPTED"
                    self.save(record)
                else:
                    self.records[number] = record
            except (OSError, ValueError) as exc:
                # 保留坏记录供恢复，不能让同号重送覆盖原件
                self.unreadable.add(path.parent)
                logger.error("运行索引不可用 directory=%s type=%s", path.parent.name, type(exc).__name__)

    def directory(self, number: str):
        # 请求号区分大小写，Windows 文件系统默认不区分
        return self.root / sha256(number.encode()).hexdigest()

    def get(self, number: str):
        record = self.history(number=number)
        return record.worker if record else None

    def cancel(self, number: str) -> Worker | None:
        """协作式取消运行中的任务；终态任务幂等返回当前快照"""
        with self.lock:
            if self.directory(number) in self.unreadable:
                raise UnreadableRun
            record = self.records.get(number)
            if record is None:
                return None
            if record.worker.state != "RUNNING":
                return record.worker
            self.cancelled.add(number)
            worker = record.worker.model_copy(
                update={"state": "FAILED", "error_code": "RUN_CANCELLED"}
            )
            self.save(record.model_copy(update={"worker": worker}))
            return worker

    def history(self, *, number: str | None = None, digest: str | None = None) -> Execution | None:
        with self.lock:
            if digest is not None:
                return next((r for r in self.records.values() if r.bundle_digest == digest), None)
            if number is None:
                return None
            if self.directory(number) in self.unreadable:
                raise UnreadableRun
            return self.records.get(number)

    def save(self, record: Execution):
        number = record.meta.request_no
        directory = self.directory(number)
        temp = directory / "execution.tmp"
        temp.write_text(record.model_dump_json(), encoding="utf-8")
        temp.replace(directory / "execution.json")
        self.records[number] = record

    def submit(self, meta: Internal, stream: BinaryIO, filename: str | None = None):
        if self.execute is None and self.get(meta.request_no) is None:
            return None
        self.root.mkdir(parents=True, exist_ok=True)
        # 在锁外完成大文件暂存和摘要计算，避免阻塞状态查询
        with TemporaryDirectory(dir=self.root) as staging:
            source = Path(staging) / "input"
            digest = sha256()
            with source.open("wb") as target:
                while chunk := stream.read(1024 * 1024):
                    digest.update(chunk)
                    target.write(chunk)
            return self.register(meta, source, digest.hexdigest(), _safe_source_name(filename))

    def register(self, meta: Internal, source: Path, digest: str, source_name: str = "input"):
        number = meta.request_no
        with self.lock:
            existing = self.records.get(number)
            if existing:
                if existing.meta != meta or existing.digest != digest:
                    raise Conflict
                return existing.worker.state
            directory = self.directory(number)
            if directory in self.unreadable:
                raise UnreadableRun
            directory.mkdir(parents=True, exist_ok=True)
            target = source.replace(directory / "input")
            record = Execution(meta=meta, digest=digest, worker=Worker(), source_name=source_name)
            try:
                self.save(record)
            except OSError:
                target.unlink(missing_ok=True)
                raise
            self.pool.submit(self.run, record)
            return record.worker.state

    def run(self, record: Execution):
        number = record.meta.request_no
        directory = self.directory(number)
        bundle = directory / "bundle.zip"
        worker = record.worker

        def report(progress: int, step: Step):
            nonlocal worker
            with self.lock:
                if number in self.cancelled:
                    raise RunCancelled
            if not worker.progress <= progress < 100 or step.step_no != len(worker.steps) + 1:
                raise ValueError("步骤序号或进度异常")
            worker = Worker(progress=progress, steps=[*worker.steps, step])
            with self.lock:
                if number in self.cancelled:
                    raise RunCancelled
                self.save(record.model_copy(update={"worker": worker}))

        with self.lock:
            if number in self.cancelled:
                return

        raw_input = directory / "input"
        source = raw_input
        alias: Path | None = None
        if record.source_name and record.source_name != "input" and Path(record.source_name).name == record.source_name:
            alias = directory / record.source_name
            try:
                if alias.exists():
                    alias.unlink()
                try:
                    os.link(raw_input, alias)
                except OSError:
                    copyfile(raw_input, alias)
                source = alias
            except OSError:
                alias = None
                source = raw_input

        try:
            self.execute(record.meta, source, bundle, report)
            with self.lock:
                if number in self.cancelled:
                    raise RunCancelled
            if not is_zipfile(bundle):
                raise ValueError("候选包无效")
            with bundle.open("rb") as stream:
                record = record.model_copy(update={"bundle_digest": file_digest(stream, "sha256").hexdigest()})
            worker = Worker(state="READY", progress=100, steps=worker.steps)
        except RunCancelled:
            logger.info("解析任务已按请求取消 request_no=%s", number)
            worker = worker.model_copy(update={"state": "FAILED", "error_code": "RUN_CANCELLED"})
        except Exception as exc:
            logger.error("解析执行失败 request_no=%s type=%s", number, type(exc).__name__)
            worker = worker.model_copy(update={"state": "FAILED", "error_code": "EXECUTION_FAILED"})
        finally:
            if alias is not None:
                try:
                    alias.unlink(missing_ok=True)
                except OSError:
                    pass
        with self.lock:
            if number in self.cancelled and worker.state == "READY":
                worker = worker.model_copy(update={"state": "FAILED", "error_code": "RUN_CANCELLED"})
            self.cancelled.discard(number)
            try:
                self.save(record.model_copy(update={"worker": worker}))
            except OSError:
                logger.error("终态写入失败 request_no=%s", number)
                current = self.records[number]
                current.worker = current.worker.model_copy(
                    update={"state": "FAILED", "error_code": "STORAGE_ERROR"}
                )
