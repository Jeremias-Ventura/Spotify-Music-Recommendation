import { cookies } from "next/headers";
import type { User } from "./types";

/** A pretend sign-in, so signed-in and signed-out screens can be built. */
const NAME = "sample_signed_in";

export async function sampleUser(): Promise<User | null> {
  return (await cookies()).has(NAME) ? { name: "Sample listener", picture: null } : null;
}

export async function setSampleUser(signedIn: boolean): Promise<void> {
  const jar = await cookies();
  if (signedIn) jar.set(NAME, "1", { httpOnly: true, sameSite: "lax", path: "/" });
  else jar.delete(NAME);
}
