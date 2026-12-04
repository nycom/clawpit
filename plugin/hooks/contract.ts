import { stderr } from './faults'

// The savvy-progress atom contract this clawpit reads. savvy writes its number to savvy-progress.contract at boot since
// 1.6.0; a build up to 1.5.0 writes none and is contract 1.
export const SAVVY_CONTRACT = 1

// A written value as a contract number: anything but a whole number from 1 reads as 1. A number above SAVVY_CONTRACT is
// logged once per reader (one per load); clawpit goes on reading the atoms it knows.
export const contractReader = (log = stderr) => {
  let said = false
  return (v: unknown): number => {
    const n = typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : SAVVY_CONTRACT
    if (n > SAVVY_CONTRACT && !said) {
      said = true
      log(`clawpit: savvy-progress writes atom contract ${n}; this clawpit knows ${SAVVY_CONTRACT}, so it reads only the atoms it knows`)
    }
    return n
  }
}
