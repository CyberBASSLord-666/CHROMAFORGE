"""Local separator regressions. Run with optional native/requirements-separation.txt installed."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import separate_stems as tool


class LocalSeparationTests(unittest.TestCase):
    def setUp(self):
        try:
            tool.libraries(inference=True)
        except ValueError as error:
            self.skipTest(str(error))
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.source = self.folder / "original.wav"
        self.destination = self.folder / "My Song Stems"
        self.cache = self.folder / "weights"

    def write(self, rate=48000, frames=76013):
        time = tool.np.arange(frames, dtype=tool.np.float64) / rate
        tool.sf.write(str(self.source), .3 * tool.np.sin(2 * tool.np.pi * 190 * time), rate, subtype="FLOAT")

    def test_frame_exact_resample_and_stereo_for_mono(self):
        for rate in (8000, 44100, 48000, 96000, 192000):
            for length in (76013, 76015):
                with self.subTest(rate=rate, frames=length):
                    self.write(rate, length)
                    converted = self.folder / "44100.wav"
                    returned = self.folder / "restored.wav"
                    with tool.sf.SoundFile(str(self.source)) as original, tool.sf.SoundFile(
                        str(converted), "w", samplerate=44100, channels=2, subtype="FLOAT"
                    ) as stream:
                        tool.convert_blocks(original, stream, round(length*44100/rate), tool.no_cancel)
                    with tool.sf.SoundFile(str(converted)) as native, tool.sf.SoundFile(
                        str(returned), "w", samplerate=rate, channels=2, subtype="FLOAT"
                    ) as output:
                        tool.convert_blocks(native, output, length, tool.no_cancel)
                    audio, actual_rate = tool.sf.read(str(returned), dtype="float32")
                    reference, _ = tool.sf.read(str(self.source), dtype="float32")
                    self.assertEqual(rate, actual_rate)
                    self.assertEqual((length, 2), audio.shape)
                    self.assertTrue(tool.np.array_equal(audio[:, 0], audio[:, 1]))
                    self.assertLess(tool.np.max(tool.np.abs(audio[500:-500, 0] - reference[500:-500])), .0001)

    def test_invalid_weights_and_output_collision(self):
        self.write()
        with self.assertRaisesRegex(ValueError, "Missing or damaged"):
            tool.separate_file(self.source, self.destination, self.cache)
        self.assertFalse(self.destination.exists())
        archive = self.folder / "onnx_B.zip"
        archive.write_bytes(b"corrupt archive")
        with self.assertRaisesRegex(ValueError, "checksum differs"):
            tool.install_models(self.cache, archive)
        self.assertFalse(self.cache.exists())
        self.destination.mkdir()
        existing = self.destination/"KEEP.wav"
        existing.write_bytes(b"keep")
        with self.assertRaisesRegex(ValueError, "already exists"):
            tool.separate_file(self.source, self.destination, self.cache)
        self.assertEqual(b"keep", existing.read_bytes())

    def test_cancel_removes_partial_work(self):
        self.write()
        def interrupt(*args):
            Path(args[1]).write_bytes(b"partial")
            raise tool.Cancelled()
        with patch.object(tool, "verify_models"), patch.object(tool, "run_model", side_effect=interrupt):
            with self.assertRaises(tool.Cancelled):
                tool.separate_file(self.source, self.destination, self.cache)
        self.assertEqual([self.source], list(self.folder.iterdir()))

    def test_worker_crash_reports_and_releases_output(self):
        self.write()
        with patch.object(tool, "verify_models"):
            with self.assertRaises(ValueError):
                tool.separate_file(self.source, self.destination, self.cache)
        self.assertEqual([self.source], list(self.folder.iterdir()))

    def test_nyquist_limited_spectral_round_trip(self):
        # Test the complete official Hann/STFT/ISTFT spacing with a tone below all model frequency cutoffs.
        for target, (nfft, frames, _) in tool.TARGETS.items():
            window, norm = tool.windows(nfft, frames)
            n = tool.HOP*(frames-1)
            t = tool.np.arange(n) / tool.MODEL_RATE
            x = tool.np.stack([tool.np.sin(2*tool.np.pi*f*t) for f in (260, 520)], axis=1).astype("float32")
            spectrum = tool.spectrum(x, nfft, window)
            self.assertEqual((1, 4, tool.BINS, frames), spectrum.shape, target)
            y = tool.waveform(spectrum, nfft, window, norm)
            self.assertLess(float(tool.np.max(tool.np.abs(x[nfft:-nfft] - y[nfft:-nfft]))), 1e-5, target)


if __name__ == "__main__":
    unittest.main()
