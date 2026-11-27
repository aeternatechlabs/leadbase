import { BrandLockup } from "@/components/brand";

export default function Index() {
  return (
    <main className="flex flex-1 items-center justify-center">
      <h1>
        <BrandLockup size="lg" showMaker />
      </h1>
    </main>
  );
}
