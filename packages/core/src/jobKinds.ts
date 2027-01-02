/** A project's "Who does what" list (the server's jobKinds.ts says how it's used). */
export interface JobChoice {
  /** 'claude', 'codex', or the id of one of your own AI agents */
  engine: string
  /** '' = Auto: the automation's model on its own AI, else that AI's default */
  model: string
}

export interface JobKind {
  id: string
  name: string
  /** what belongs to it, in a line */
  about: string
  first: JobChoice
  /** steps in when the first is at its limit (null: the to-do waits) */
  backup: JobChoice | null
}
