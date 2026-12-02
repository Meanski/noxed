/** A connection's session-log setting as the form shows it: follow Settings, or always/never record. */
export type RecordOutputChoice = 'default' | 'on' | 'off'

export function toRecordOutputChoice(value: boolean | undefined): RecordOutputChoice {
  if (value === undefined) return 'default'
  return value ? 'on' : 'off'
}

export function fromRecordOutputChoice(choice: RecordOutputChoice): boolean | undefined {
  if (choice === 'default') return undefined
  return choice === 'on'
}
