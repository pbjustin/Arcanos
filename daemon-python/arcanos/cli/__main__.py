"""Module entrypoint for `python -m arcanos.cli`."""

if __name__ == "__main__":
    from multiprocessing import freeze_support

    freeze_support()
    from .cli import main

    main()
