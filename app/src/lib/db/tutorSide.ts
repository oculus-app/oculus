import { getDb } from "./connection";
import type { SideChat, SideMessage } from "@/lib/harness/tutorSide";

export type SideRow = SideMessage & SideChat;

/** Every side window message of a thread, as `harness/tutor/side/` stores
 *  them, oldest first. */
export async function getSideMessages(threadId: number): Promise<SideRow[]> {
  const db = await getDb();
  return db.select<SideRow[]>(THREAD_SIDE_SQL, [threadId]);
}

export const THREAD_SIDE_SQL = `SELECT id, thread_id AS threadId, anchor_item AS anchor, question, role, text
  FROM tutor_side_messages WHERE thread_id = $1 ORDER BY id`;
