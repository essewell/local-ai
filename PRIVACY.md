# Privacy

SpudDeck runs on your computer. It has no account, no analytics, no ads and no crash reporting, and it sends nothing to the people who make it.

## What it stores, and where

Everything stays on your computer:

- **A database** (`data` folder): your agents, what you typed, what the models answered, arena votes, anything you asked a card to remember, experiment and speed-test results, and earlier versions of files that agents changed.
- **The workspace** (`workspace` folder): the only folder agents can read and write.
- **Your browser's local storage:** small preferences, such as sound on or off and which card you picked.

To erase it all, close SpudDeck and delete the `data` and `workspace` folders, then clear your browser's data for `127.0.0.1`.

## What goes over the network

SpudDeck talks to [Ollama](https://ollama.com), the program that runs the models, at `127.0.0.1`, which is your own computer. It listens only on that address, so other computers can't reach it.

Ollama also offers **cloud models** (their names end in `cloud`), which run on Ollama's servers. If you pick one, your prompts are sent there.

If you change the `SPUDDECK_OLLAMA_URL` setting to point at another machine, your prompts are sent to that machine.

Ollama is a separate program with its own behaviour, such as downloading models and checking for updates. Its own privacy policy covers that.

## Reporting a problem

Problem reports on GitHub are public. Anything you paste there can be read by anyone.
