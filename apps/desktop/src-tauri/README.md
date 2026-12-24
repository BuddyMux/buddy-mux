# Tauri Host

This directory will contain the Tauri Host, command/event registration, process lifecycle integration and composition root. Keep command handlers thin: validate transport input, call Application use cases and map stable result/error contracts.

Do not put domain decisions or SQL in Tauri command handlers.
