"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { runAction, type ActionResult } from "@/lib/actions";
import { requireUser } from "@/lib/auth/current";
import { db } from "@/lib/db";
import { MAX_LEVEL, MIN_LEVEL } from "@/lib/levels";
import { MAX_FOCUS, MAX_STRENGTHS } from "@/lib/strengths";
import { UserError } from "@/lib/store/access";
import { sameTeam } from "@/lib/pairs";
import { memberNames, storedNamesProblem } from "@/lib/sensitive";
import { addPair, addTag, removePair, removeTag, setLevel, setStrengths, type PairKind } from "@/lib/store/tags";

const id = z.string().max(100);
const input = z.object({ groupId: id, memberId: id, tag: z.string().max(100) });

/** Only players get tags, and only members of a group the user has access to. */
async function checkMembers(groupId: string, ...memberIds: string[]) {
  const user = await requireUser();
  const group = user.data.groups.find((g) => g.id === groupId);
  for (const memberId of memberIds) {
    const m = group?.members.find((x) => x.id === memberId);
    if (!group || !m) throw new UserError("Fant ikke spilleren.");
    if (m.kind !== "player") throw new UserError("Bare spillere kan få tagger.");
  }
  return user;
}

export async function addTagAction(groupId: string, memberId: string, tag: string): Promise<ActionResult<string>> {
  return runAction("Lagring av tagg", async () => {
    const v = input.parse({ groupId, memberId, tag });
    const user = await checkMembers(v.groupId, v.memberId);
    const group = user.data.groups.find((g) => g.id === v.groupId);
    const np = storedNamesProblem([v.tag], memberNames(group?.members ?? []));
    if (np) throw new UserError(np);
    const t = await addTag(await db(), user.access, user.rights, v.groupId, v.memberId, v.tag);
    refresh();
    return { data: t };
  });
}

export async function removeTagAction(groupId: string, memberId: string, tag: string): Promise<ActionResult> {
  return runAction("Sletting av tagg", async () => {
    const v = input.parse({ groupId, memberId, tag });
    const user = await checkMembers(v.groupId, v.memberId);
    await removeTag(await db(), user.access, user.rights, v.groupId, v.memberId, v.tag);
    refresh();
    return { data: undefined };
  });
}

export async function setLevelAction(groupId: string, memberId: string, level: number | null): Promise<ActionResult> {
  return runAction("Lagring av nivå", async () => {
    const v = z.object({ groupId: id, memberId: id, level: z.number().int().min(MIN_LEVEL).max(MAX_LEVEL).nullable() }).parse({ groupId, memberId, level });
    const user = await checkMembers(v.groupId, v.memberId);
    await setLevel(await db(), user.access, user.rights, v.groupId, v.memberId, v.level);
    refresh();
    return { data: undefined };
  });
}

/** Styrketagger (prepared; no screen uses it yet). Keys only, checked against the fixed lists in the store. */
export async function setStrengthsAction(groupId: string, memberId: string, strengths: string[], focus: string[]): Promise<ActionResult> {
  return runAction("Lagring av styrker", async () => {
    const key = z.string().max(40);
    const v = z
      .object({ groupId: id, memberId: id, strengths: z.array(key).max(MAX_STRENGTHS), focus: z.array(key).max(MAX_FOCUS) })
      .parse({ groupId, memberId, strengths, focus });
    const user = await checkMembers(v.groupId, v.memberId);
    await setStrengths(await db(), user.access, user.rights, v.groupId, v.memberId, v.strengths, v.focus);
    refresh();
    return { data: undefined };
  });
}

/** «Spiller godt med» (together) or «Bør ikke være på samme lag» (apart). No reason is taken or stored. */
export async function setPairAction(groupId: string, memberId: string, otherId: string, paired: boolean, kind: PairKind = "together"): Promise<ActionResult> {
  return runAction("Lagring av par", async () => {
    const v = z
      .object({ groupId: id, memberId: id, otherId: id, paired: z.boolean(), kind: z.enum(["together", "apart"]) })
      .parse({ groupId, memberId, otherId, paired, kind });
    const user = await checkMembers(v.groupId, v.memberId, v.otherId);
    const members = user.data.groups.find((g) => g.id === v.groupId)?.members ?? [];
    const subs = (memberId: string) => members.find((m) => m.id === memberId)?.subgroupIds ?? [];
    if (v.paired && !sameTeam(subs(v.memberId), subs(v.otherId))) throw new UserError("Velg en spiller fra samme lag.");
    const d = await db();
    if (v.paired) await addPair(d, user.access, user.rights, v.groupId, v.memberId, v.otherId, v.kind);
    else await removePair(d, user.access, user.rights, v.groupId, v.memberId, v.otherId, v.kind);
    refresh();
    return { data: undefined };
  });
}
