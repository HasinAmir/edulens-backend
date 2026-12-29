def extract_plain_text(content: bytes) -> str:
    """Decode UTF-8 plain-text content and trim surrounding whitespace."""
    return content.decode("utf-8").strip()
