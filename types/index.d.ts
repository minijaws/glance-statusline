export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number
export type MainModel = { model: string; effort?: Effort }

declare module 'claude-code' {
  interface PluginState {
    'glance-statusline': { main: MainModel | null; mainTurns: string[] }
  }
}
