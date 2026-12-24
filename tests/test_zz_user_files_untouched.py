
# tests/test_zz_user_files_untouched.py

"""
Runs last (test discovery goes through the files in name order): the user's real settings.json (API keys), its .bak
copies, backend/.env and its .bak must look exactly as they did when the run started - same existence, size and
modification time. They are never opened, only stat()-ed (tests/okt_test_env.py takes the first look before any app
code runs; it also warns at the end of a run of a single test file, which does not include this one).

If it fails while the app itself was open and saving its settings, run the tests again with the app closed.
"""

import unittest

import okt_test_env as env


class UserFilesUntouched(unittest.TestCase):

    def test_user_files_untouched(self):
        if not env.USER_FILES:
            self.skipTest("started by another test, not by the run itself")
        self.assertEqual(env.changed_user_files(), [], "a test changed the user's own files")


if __name__ == "__main__":
    unittest.main()
