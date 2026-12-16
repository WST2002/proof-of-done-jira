// A restore patch as one shell command. The quoted here-document keeps every character as is and always ends the
// patch with a newline, so it still applies when the block is copied by selecting it (selection drops the last newline).
// Carriage returns do not survive a paste into a terminal, so they are left out and git is told to ignore that difference.
export const applyCommand = (patch) => `git apply --ignore-whitespace <<'PROOF_OF_DONE_PATCH'\n${patch.replace(/\r/g, "").replace(/\n?$/, "\n")}PROOF_OF_DONE_PATCH`;
