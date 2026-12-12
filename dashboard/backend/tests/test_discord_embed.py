import unittest

from services.discord_embed import notification_payload


class NotificationTests(unittest.TestCase):
    def test_fallback_title_uses_words(self):
        embed = notification_payload("scheduled_restart", None, "In five minutes")["embeds"][0]
        self.assertEqual(embed["title"], "Scheduled restart")
        self.assertEqual(embed["description"], "In five minutes")
        self.assertEqual(embed["footer"]["text"], "Arrakis Command Nexus")

    def test_custom_title_keeps_textual_event_context(self):
        embed = notification_payload("backup_failed", "Weekly snapshot", "Disk full")["embeds"][0]
        self.assertEqual(embed["title"], "Weekly snapshot")
        self.assertIn("Backup failed", embed["footer"]["text"])
