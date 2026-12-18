"""Create local credentials from a private terminal prompt without shell history."""
from getpass import getpass
import os
from pathlib import Path
import re


def main():
    """Write a new owner-only environment file without overwriting existing settings."""
    path = Path(__file__).with_name(".env")
    if path.exists():
        raise SystemExit("lab/.env already exists. Edit its LAB_OPENAI_API_KEY and LAB_OPENAI_MODEL directly.")
    model = input("OpenAI model ID supporting structured output: ").strip()
    if model.startswith("sk-") or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}", model):
        raise SystemExit("Expected a model ID.")
    key = getpass("OpenAI API key (hidden): ").strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", key):
        raise SystemExit("Invalid key format.")
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as settings:
        settings.write(f"LAB_OPENAI_API_KEY={key}\nLAB_OPENAI_MODEL={model}\n")
    print("Saved lab/.env. Recreate the matching-lab service to apply the settings.")


if __name__ == "__main__":
    main()
