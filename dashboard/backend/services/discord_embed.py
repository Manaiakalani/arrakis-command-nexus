"""Presentation for server notifications. No delivery or account state."""
from __future__ import annotations

_COLORS = {
    "start": 0x2ECC71,
    "stop": 0xE74C3C,
    "crash": 0xE67E22,
    "backup_completed": 0x2ECC71,
    "backup_failed": 0xE74C3C,
    "scheduled_restart": 0xF4B65F,
    "update_available": 0xF4B65F,
    "test": 0x9B59B6,
}


def notification_payload(event_type: str, title: str | None, message: str) -> dict:
    label = event_type.replace("_", " ").replace("-", " ").strip().capitalize() or "Server event"
    return {
        "embeds": [{
            "title": title or label,
            "description": message,
            "color": _COLORS.get(event_type, 0x3498DB),
            "footer": {"text": f"Arrakis Command Nexus · {label}" if title else "Arrakis Command Nexus"},
        }]
    }
