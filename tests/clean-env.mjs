// Fake harnesses implement launches only. Preflight tests opt back in with controlled responses.
process.env.AGENT_FARM_PREFLIGHT='off';
// Keep the test runner's temporary home and config root. Drop overrides inherited from an agent launch.
for(const key of [
 'AGENT_FARM_PARENT','AGENT_FARM_SNAPSHOT','AGENT_FARM_CLI',
 'CLAUDE_CONFIG_DIR','CODEX_HOME','AGENT_FARM_NATIVE_CODEX_HOME','ORCHESTRA_NATIVE_CODEX_HOME',
 'OPENCODE_CONFIG','OPENCODE_CONFIG_CONTENT','OPENCODE_CONFIG_DIR','AGENT_FARM_NATIVE_OPENCODE_CONFIG_HOME',
 'XDG_CONFIG_HOME','XDG_DATA_HOME'
])delete process.env[key];
