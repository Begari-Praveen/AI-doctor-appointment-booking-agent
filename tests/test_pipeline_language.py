import unittest

from pipeline import VOICE_ASSISTANT_SYSTEM_INSTRUCTION


class PipelineLanguageTests(unittest.TestCase):
    def test_assistant_is_instructed_to_reply_in_english(self) -> None:
        self.assertIn(
            "Always respond in English, regardless of the language the caller uses.",
            VOICE_ASSISTANT_SYSTEM_INSTRUCTION,
        )


if __name__ == "__main__":
    unittest.main()
