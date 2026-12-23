from pathlib import Path


def directory(bundle: Path, attempt: int) -> Path:
    return bundle.parent / "attempts" / str(attempt)


def summary(candidate: dict) -> dict:
    quality = candidate["quality"]
    return {"quality_score": quality["quality_score"], "warned": quality["warned"]}


def better(candidate: dict, first: dict) -> bool:
    def rank(result):
        quality = result["quality"]
        return quality["quality_score"], -quality["warned"]

    return rank(candidate) > rank(first)
