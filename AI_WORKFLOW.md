# AI-assisted workflow

When making changes with AI assistance:

1. Read the existing implementation and tests before editing.
2. Keep changes focused on the requested behavior and preserve established interfaces.
3. Add or update focused tests for behavior changes.
4. Run `pytest` and report any checks that could not be completed.
5. Do not place credentials or other secrets in source files; configure them through environment variables.
