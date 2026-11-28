"""Desktop selection of installed plug-ins. Listing a path never loads native code."""
import errno
import os
import sys
from pathlib import Path


def installed_roots():
    home = Path.home()
    if sys.platform == "darwin":
        return [base / kind for base in (home / "Library/Audio/Plug-Ins", Path("/Library/Audio/Plug-Ins"))
                for kind in ("VST3", "Components")]
    if sys.platform == "win32":
        return [Path(os.environ[key]) / suffix for key, suffix in
                (("CommonProgramFiles", "VST3"), ("LOCALAPPDATA", "Programs/Common/VST3")) if os.environ.get(key)]
    return [home / ".vst3", Path("/usr/local/lib/vst3"), Path("/usr/lib/vst3")]


def installed_plugins(roots):
    suffixes = (".vst3", ".component") if sys.platform == "darwin" else (".vst3",)
    found = set()
    def visit(folder, allow_vendor):
        try:
            for path in folder.iterdir():
                if path.suffix.lower() in suffixes:
                    found.add(str(path))
                elif allow_vendor and not path.is_symlink() and path.is_dir():
                    visit(path, False)
        except OSError:
            pass
    for root in roots:
        visit(root, True)
    return sorted(found, key=lambda name: (Path(name).name.casefold(), name.casefold()))


def setup_commands():
    if sys.platform == "win32":
        return (r"py -3.12 -m venv .chroma-native" + "\n" +
                r".\.chroma-native\Scripts\python.exe -m pip install -r native\requirements.txt")
    return ("python3 -m venv .chroma-native\n"
            ".chroma-native/bin/python -m pip install -r native/requirements.txt")


def choose(previous, error, problem, validate):
    try:
        import tkinter as tk
        from tkinter import filedialog, ttk
        root = tk.Tk()
    except (ImportError, RuntimeError, OSError) as exc:
        raise RuntimeError("The desktop picker needs Tk and a graphical session. You can still launch with "
                           'python native/companion.py --plugin "path/to/installed/plugin.vst3".') from exc
    except tk.TclError as exc:
        raise RuntimeError("Open the picker in a graphical desktop, or use "
                           'python native/companion.py --plugin "path/to/installed/plugin.vst3".') from exc

    root.title("CHROMAFORGE · Desktop plug-ins")
    frame = ttk.Frame(root, padding=16)
    frame.pack(fill="both", expand=True)
    frame.columnconfigure(0, weight=1)
    result = None
    def close():
        root.destroy()
    root.protocol("WM_DELETE_WINDOW", close)
    root.bind("<Escape>", lambda _: close())
    ttk.Label(frame, text="Start a native plug-in session", font="TkHeadingFont").grid(sticky="w")
    if problem:
        ttk.Label(frame, text=problem, wraplength=480).grid(pady=8, sticky="w")
        if "requirements.txt" in problem:
            ttk.Label(frame, text="In the extracted CHROMAFORGE folder, run these commands once. "
                                  "Then reopen the desktop launcher.", wraplength=480).grid(sticky="w")
            commands = setup_commands()
            text = tk.Text(frame, height=3, width=62, wrap="char")
            text.insert("1.0", commands)
            text.configure(state="disabled")
            text.grid(pady=8, sticky="ew")
            def copy():
                root.clipboard_clear()
                root.clipboard_append(commands)
                copied.set("Setup commands copied")
            copied = tk.StringVar(value="Copy setup commands")
            ttk.Button(frame, textvariable=copied, command=copy).grid(sticky="w")
        ttk.Button(frame, text="Close", command=close).grid(pady=(10, 0), sticky="e")
        root.mainloop()
        return None

    ttk.Label(frame, text="Choose an installed plug-in you trust, or browse to its file or bundle folder. "
                          "Optional effects process the sound in the order shown.", wraplength=520).grid(sticky="w", pady=(4, 10))
    choices = installed_plugins(installed_roots())
    values = []
    rows = ttk.Frame(frame)
    rows.grid(sticky="ew")
    rows.columnconfigure(0, weight=1)
    status = tk.StringVar(value=error or "Open studio starts your browser. Keep the launcher terminal open while playing.")
    def add_row(value=""):
        index = len(values)
        name = "Instrument or effect" if index == 0 else "Insert effect " + str(index)
        ttk.Label(rows, text=name).grid(row=index * 2, column=0, columnspan=3, sticky="w", pady=(4, 2))
        selected = tk.StringVar(value=value)
        combo = ttk.Combobox(rows, textvariable=selected, values=choices, width=38)
        combo.grid(row=index * 2 + 1, column=0, sticky="ew")
        values.append(selected)
        def browse(folder):
            initial = Path(selected.get()).expanduser().parent if selected.get() else None
            options = dict(parent=root, title="Choose " + name.lower())
            if initial and initial.is_dir():
                options["initialdir"] = str(initial)
            if folder:
                chosen = filedialog.askdirectory(**options, mustexist=True)
            else:
                patterns = ("*.vst3", "*.component") if sys.platform == "darwin" else ("*.vst3",)
                chosen = filedialog.askopenfilename(**options, filetypes=[("Installed plug-ins", patterns), ("All files", "*")])
            if chosen:
                selected.set(chosen)
                combo.focus_set()
        ttk.Button(rows, text="Choose file", command=lambda: browse(False)).grid(row=index * 2 + 1, column=1, padx=(5, 0))
        ttk.Button(rows, text="Choose folder", command=lambda: browse(True)).grid(row=index * 2 + 1, column=2, padx=(5, 0))
        if len(values) == 5:
            add.state(["disabled"])
        combo.focus_set()
    def accept():
        nonlocal result
        paths = [value.get().strip() for value in values]
        if not paths[0]:
            status.set("Choose the instrument or effect first.")
            return
        try:
            result = validate(Path(paths[0]), [Path(p) for p in paths[1:] if p])
        except (ValueError, OSError) as exc:
            status.set(str(exc))
            return
        close()
    add = ttk.Button(frame, text="Add insert effect", command=add_row)
    add.grid(pady=8, sticky="w")
    ttk.Label(frame, textvariable=status, wraplength=520).grid(sticky="w", pady=(4, 10))
    actions = ttk.Frame(frame)
    actions.grid(sticky="e")
    ttk.Button(actions, text="Cancel", command=close).pack(side="left", padx=4)
    ttk.Button(actions, text="Open studio", command=accept).pack(side="left")
    root.bind("<Control-Return>", lambda _: accept())
    root.bind("<Command-Return>" if sys.platform == "darwin" else "<Alt-o>", lambda _: accept())
    for value in previous or [""]:
        add_row(str(value))
    root.mainloop()
    return result


def pick_and_launch(args, launch, validate, setup_problem, plugin_error):
    previous = []
    error = ""
    while True:
        paths = choose(previous, error, setup_problem(), validate)
        if paths is None:
            return
        args.plugin, *args.insert = paths
        print("Opening the local studio with " + args.plugin.name + "…", flush=True)
        try:
            launch(args)
            return
        except (plugin_error, OSError, ValueError) as exc:
            error = str(exc)
            if isinstance(exc, OSError) and exc.errno == errno.EADDRINUSE:
                error = ("The usual studio port is already open. Close the other companion, then try Open studio again. "
                         "For a separate session, use the terminal launcher with --port 0.")
            previous = paths
