import { refreshBea } from "../supabase/functions/_shared/bea.ts";
const items = await refreshBea(() => Promise.resolve());
console.log("BEA offers with supported terms:", items.length);
console.log("With single regular price:", items.filter((i) => i.regularOre).length);
console.log("Stock unknown:", items.filter((i) => i.stock === "unknown").length);
