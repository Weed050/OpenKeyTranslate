# backend/utils/ui_text.py

"""
A sentence for the user that the pages can show in the interface language.

The backend writes English (log, API, tests), the translations live with the pages (frontend/lang/*.json, keyed by the
English text). A finished sentence with a folder name or a number inside cannot be looked up there, so the backup's
results, the folder scan's report and the import errors stayed English in the Polish interface (23.12.2026).
UiText keeps the two parts apart: it IS the finished English string (prints, joins, compares and goes into JSON like
any other), and detail() gives the template + the values, from which the page builds its own: tr(text, args) in
frontend/js/lang.js.

The template must be a plain string literal in the call: backend/scripts/check_lang.py collects it from the source
(BACKEND_CALLS there) into frontend/lang/en.json - a new one without a Polish entry fails that check. Numbers go in as
"{n}" without a plural ending ("pages: {n}"), one template has one form.
"""


class UiText(str):
    """UiText("Folder not found: {path}", path=p) - see the module doc."""

    text: str
    values: dict

    def __new__(cls, text: str, **values):
        self = super().__new__(cls, text.format(**values) if values else text)
        self.text = text
        self.values = {k: v if isinstance(v, (int, float)) else str(v) for k, v in values.items()}
        return self

    def detail(self) -> dict:
        """{"message": the English sentence, "text": its template, "args": the values} - for the page."""
        return {"message": str(self), "text": self.text, "args": self.values}


def details(lines) -> list[dict]:
    """detail() of every line; a plain string (written before UiText, or by a library) stays as it is."""
    return [line.detail() if isinstance(line, UiText) else {"message": str(line), "text": str(line), "args": {}}
            for line in lines]
