import sys
import time
from pathlib import Path


def convert(source: Path, target: Path) -> None:
    import pythoncom
    import win32com.client

    pythoncom.CoInitialize()
    application = None
    try:
        suffix = target.suffix.lower()
        if suffix == ".docx":
            application = win32com.client.DispatchEx("Word.Application")
            application.Visible = False
            application.DisplayAlerts = 0
            document = application.Documents.Open(str(source), ReadOnly=True)
            try:
                document.SaveAs2(str(target), FileFormat=16)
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
        elif suffix == ".pptx":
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
                presentation.SaveAs(str(target), FileFormat=24)
            finally:
                presentation.Close()
        else:
            raise ValueError(f"unsupported legacy target: {suffix}")
    finally:
        if application is not None:
            try:
                application.Quit()
            except Exception:
                pass


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: python -m skills.legacy_office SOURCE TARGET", file=sys.stderr)
        return 2
    try:
        convert(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
