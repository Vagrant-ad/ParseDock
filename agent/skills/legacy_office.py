import shutil
import subprocess
import sys
import time
from pathlib import Path


def _convert_with_libreoffice(source: Path, target: Path) -> bool:
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        return False
    fmt = target.suffix.lower().lstrip(".")
    result = subprocess.run(
        [
            soffice,
            "--headless",
            "--convert-to",
            fmt,
            "--outdir",
            str(target.parent),
            str(source),
        ],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    produced = target.parent / f"{source.stem}.{fmt}"
    if result.returncode == 0 and produced.is_file():
        if produced != target:
            produced.replace(target)
        return True
    return False


def _export_ole_shapes(shapes, slide_no: int, shapes_dir: Path) -> None:
    count = shapes.Count
    for idx in range(1, count + 1):
        try:
            shape = shapes.Item(idx)
            shape_type = int(shape.Type)
            if shape_type == 6:  # msoGroup
                _export_ole_shapes(shape.GroupItems, slide_no, shapes_dir)
            elif shape_type in {7, 10}:  # msoEmbeddedOLEObject, msoLinkedOLEObject
                out_path = shapes_dir / f"{slide_no}_{int(shape.Id)}.png"
                shape.Export(str(out_path), 2)  # ppShapeFormatPNG = 2
        except Exception:
            continue


def convert(source: Path, target: Path, shapes_dir: Path | None = None) -> None:
    suffix = target.suffix.lower()
    com_error: Exception | None = None
    try:
        import pythoncom
        import win32com.client

        pythoncom.CoInitialize()
        application = None
        try:
            if suffix in {".docx", ".pdf"} and source.suffix.lower() in {".doc", ".docx"}:
                document = None
                for attempt in range(3):
                    if application is not None:
                        try:
                            application.Quit()
                        except Exception:
                            pass
                        application = None
                    try:
                        application = win32com.client.DispatchEx("Word.Application")
                        application.Visible = False
                        application.DisplayAlerts = 0
                        document = application.Documents.Open(
                            str(source), ReadOnly=True
                        )
                        break
                    except Exception:
                        if attempt == 2:
                            raise
                        time.sleep(2)
                try:
                    # 17 = wdFormatPDF, 16 = wdFormatDocumentDefault (.docx)
                    file_format = 17 if suffix == ".pdf" else 16
                    document.SaveAs2(str(target), FileFormat=file_format)
                finally:
                    document.Close(False)
            elif suffix == ".xlsx":
                application = win32com.client.DispatchEx("Excel.Application")
                application.Visible = False
                application.DisplayAlerts = False
                workbook = application.Workbooks.Open(str(source), ReadOnly=True)
                try:
                    workbook.SaveAs(str(target), FileFormat=51)
                finally:
                    workbook.Close(False)
            elif suffix in {".pptx", ".pdf"} and source.suffix.lower() in {".ppt", ".pptx"}:
                presentation = None
                for attempt in range(3):
                    if application is not None:
                        try:
                            application.Quit()
                        except Exception:
                            pass
                        application = None
                    try:
                        application = win32com.client.DispatchEx(
                            "PowerPoint.Application"
                        )
                        presentation = application.Presentations.Open(
                            str(source), ReadOnly=True, Untitled=False, WithWindow=False
                        )
                        break
                    except Exception:
                        if attempt == 2:
                            raise
                        time.sleep(2)
                try:
                    file_format = 32 if suffix == ".pdf" else 24
                    presentation.SaveAs(str(target), FileFormat=file_format)
                    if shapes_dir is not None and suffix == ".pdf":
                        shapes_dir.mkdir(parents=True, exist_ok=True)
                        for slide_no in range(1, presentation.Slides.Count + 1):
                            _export_ole_shapes(
                                presentation.Slides(slide_no).Shapes,
                                slide_no,
                                shapes_dir,
                            )
                finally:
                    presentation.Close()
            else:
                raise ValueError(f"unsupported legacy target: {suffix}")
            return
        finally:
            if application is not None:
                try:
                    application.Quit()
                except Exception:
                    pass
    except Exception as error:
        com_error = error

    if _convert_with_libreoffice(source, target):
        return
    if com_error is not None:
        raise com_error
    raise RuntimeError(f"conversion failed for {source.name} -> {target.name}")


def main() -> int:
    if len(sys.argv) not in {3, 4}:
        print(
            "usage: python -m skills.legacy_office SOURCE TARGET [SHAPES_DIR]",
            file=sys.stderr,
        )
        return 2
    try:
        shapes_dir = Path(sys.argv[3]) if len(sys.argv) == 4 else None
        convert(Path(sys.argv[1]), Path(sys.argv[2]), shapes_dir=shapes_dir)
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
