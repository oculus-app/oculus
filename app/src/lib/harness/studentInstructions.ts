import { invoke } from "@tauri-apps/api/core";

/** The longest instructions Settings saves; Rust refuses more
 *  (`harness/manager/student.rs`). */
export const INSTRUCTIONS_MAX = 4000;

/** The student's own instructions for every new chat; empty when unset. */
export function getStudentInstructions(): Promise<string> {
  return invoke<string>("harness_instructions_get");
}

/** Saves them; blank removes them. */
export function setStudentInstructions(text: string): Promise<void> {
  return invoke("harness_instructions_set", { text });
}
