"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useMe } from "@/lib/auth";

/** "/" sends signed-in users to Home and everyone else to sign in. */
export default function Index() {
  const me = useMe();
  const router = useRouter();
  useEffect(() => {
    if (me.isSuccess) router.replace(me.data ? "/home/" : "/login/");
    if (me.isError) router.replace("/login/");
  }, [me.isSuccess, me.isError, me.data, router]);
  return <main aria-busy="true" className="flex-1" />;
}
