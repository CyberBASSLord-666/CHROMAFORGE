"""Selection and recovery checks for the desktop launcher."""
import sys
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

from companion import ApiError, plugin_paths
from plugin_picker import installed_plugins, pick_and_launch


class DesktopPickerTests(unittest.TestCase):
    def test_discovery_lists_bundles_and_files_without_reading_plug_in_contents(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            primary = root / "Classic.vst3"
            primary.mkdir()
            (primary / "internal.vst3").touch()
            vendor = root / "Maker"
            vendor.mkdir()
            effect = vendor / "Tape.vst3"
            effect.touch()
            (root / "unrelated.wav").touch()
            self.assertEqual(installed_plugins([root, root, root / "missing"]), [str(primary), str(effect)])
            self.assertEqual(plugin_paths(primary, [effect]), [primary.resolve(), effect.resolve()])
            with self.assertRaisesRegex(ValueError, "four"):
                plugin_paths(primary, [effect] * 5)
            with self.assertRaisesRegex(ValueError, "installed"):
                plugin_paths(root / "unrelated.wav", [])
            if sys.platform != "darwin":
                component = root / "test.component"
                component.mkdir()
                with self.assertRaisesRegex(ValueError, "macOS"):
                    plugin_paths(component, [])

    def test_start_failure_keeps_chain_for_retry(self):
        paths = [Path("Piano.vst3"), Path("Tape.vst3")]
        args = Namespace()
        def launch(selection):
            self.assertEqual((selection.plugin, selection.insert), (paths[0], paths[1:]))
            raise ApiError(502, "The vendor could not open its sample library.")
        with patch("plugin_picker.choose", side_effect=[paths, None]) as picker:
            pick_and_launch(args, launch, plugin_paths, lambda: "", ApiError)
        self.assertEqual(picker.call_args_list[1].args[:2], (paths, "The vendor could not open its sample library."))

    def test_cancel_and_success_do_not_restart(self):
        with patch("plugin_picker.choose", return_value=None) as picker:
            pick_and_launch(Namespace(), lambda _: self.fail("Launched after cancel"), plugin_paths, lambda: "", ApiError)
            self.assertEqual(picker.call_count, 1)
        with patch("plugin_picker.choose", return_value=[Path("Drum.vst3")]) as picker:
            pick_and_launch(Namespace(), lambda args: self.assertEqual(args.insert, []), plugin_paths, lambda: "", ApiError)
            self.assertEqual(picker.call_count, 1)


if __name__ == "__main__":
    unittest.main()
