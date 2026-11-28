"""Create a scored Matroska movie from a reference picture and CHROMAFORGE WAV."""
import argparse
import errno
import os
import tempfile
import shutil
import subprocess
from pathlib import Path

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("picture", type=Path, help="Original video, aligned at the start of the project")
    parser.add_argument("score", type=Path, help="Exported full-length PCM WAV, starting at beat one")
    parser.add_argument("output", type=Path, help="New .mkv file")
    args = parser.parse_args()
    if not args.picture.is_file() or not args.score.is_file():
        parser.error("Choose the original movie and an exported WAV.")
    if args.score.suffix.lower() != ".wav" or args.output.suffix.lower() != ".mkv":
        parser.error("Use a WAV score and a new .mkv output path.")
    if args.output.exists():
        parser.error("The output already exists. Choose a new filename.")
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        parser.error("Install FFmpeg on this computer.")
    # FFmpeg copies the encoded video and keeps the score aligned to its start.
    # Padding/shortest keeps the original picture duration even with a short score.
    with tempfile.TemporaryDirectory(dir=args.output.parent) as temporary:
        staged = Path(temporary) / "movie.mkv"
        subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-i", str(args.picture.resolve()),
                        "-i", str(args.score.resolve()), "-map", "0:v:0", "-map", "1:a:0",
                        "-c:v", "copy", "-af", "apad", "-c:a", "pcm_f32le",
                        "-shortest", "-y", str(staged)], check=True)
        # Publish only a completed render, preserving any concurrently created destination.
        try:
            os.link(staged, args.output)
        except OSError as error:
            if error.errno not in (errno.EPERM, errno.ENOTSUP, errno.EACCES, errno.ENOSYS):
                raise
            with args.output.open("xb") as destination:
                try:
                    with staged.open("rb") as source:
                        shutil.copyfileobj(source, destination)
                except BaseException:
                    destination.close()
                    args.output.unlink()
                    raise
    print("Saved", args.output)
if __name__ == "__main__":
    main()
