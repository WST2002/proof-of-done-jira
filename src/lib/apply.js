// A restore patch as one shell command. The quoted here-document keeps every character as is and always ends the
// patch with a newline, so it still applies when the block is copied by selecting it (selection drops the last newline).
export const applyCommand = (patch) => `git apply <<'PROOF_OF_DONE_PATCH'\n${patch.endsWith("\n") ? patch : `${patch}\n`}PROOF_OF_DONE_PATCH`;
