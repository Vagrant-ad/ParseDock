import json
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from app.models import Step


def write_bundle(path: Path, root: Path, candidate: dict, steps: list[Step], snapshots: dict):
    files = {}

    def encode(data):
        return json.dumps(data, ensure_ascii=False, allow_nan=False).encode()

    with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
        for name, data in (
            ("candidate.json", encode(candidate)),
            ("steps.json", encode([step.model_dump(mode="json") for step in steps])),
        ):
            archive.writestr(name, data)
            files[name] = sha256(data).hexdigest()
        for directory in ("assets", "previews", "snapshots"):
            archive.mkdir(directory)
        root = root.resolve()
        previews = (root / "previews").glob("*")
        names = [asset["path"] for asset in candidate["assets"]]
        names.extend(f"previews/{item.name}" for item in sorted(previews) if item.is_file())
        sources = {name: (root / name, None) for name in names}
        sources.update(snapshots)
        for name, (source, expected) in sources.items():
            if source.resolve() != source.absolute() or "\\" in name:
                raise ValueError("候选包文件路径越界")
            digest = sha256()
            with source.open("rb") as stream, archive.open(name, "w") as member:
                while chunk := stream.read(1024 * 1024):
                    digest.update(chunk)
                    member.write(chunk)
            files[name] = digest.hexdigest()
            if expected is not None and files[name] != expected:
                raise ValueError("快照摘要不一致")
        archive.writestr("manifest.json", encode({
            "request_no": candidate["request_no"], "schema_ver": candidate["schema_ver"],
            "files": files,
        }))
