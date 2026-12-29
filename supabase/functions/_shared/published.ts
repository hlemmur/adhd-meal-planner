export type RecipeSource = {
  url: string;
  image: string;
  pantry?: string[];
  labels?: string[];
  waterMl?: number;
};
const recipePage = /^https:\/\/www\.ica\.se\/recept\/[a-z0-9-]+-\d+\/$/;
const recipeImage = /^https:\/\/assets\.icanet\.se\/[a-zA-Z0-9_./%-]+\.(jpg|jpeg|png)$/i;

const publishers = new Set(["carbgirl.com", "earthtoveg.com", "www.insidetherustickitchen.com"]);
function pageAllowed(url: string) {
  return recipePage.test(url) ||
    /^https:\/\/[a-z.]+\/[a-z0-9-]+\/$/.test(url) && publishers.has(new URL(url).hostname);
}
function imageAllowed(url: string, image: string) {
  if (!pageAllowed(url)) return false;
  if (recipePage.test(url)) return recipeImage.test(image);
  return image.startsWith(new URL(url).origin + "/wp-content/uploads/") &&
    /^https:\/\/[a-z.]+\/wp-content\/uploads\/[a-zA-Z0-9_./%-]+\.(jpg|jpeg|png)$/i.test(image);
}

export function validSource(source: RecipeSource) {
  return typeof source?.url === "string" && typeof source.image === "string" &&
    imageAllowed(source.url, source.image) &&
    (source.waterMl === undefined || Number.isFinite(source.waterMl) && source.waterMl > 0) &&
    (!source.labels ||
      Array.isArray(source.labels) &&
        source.labels.every((x) => typeof x === "string" && x.trim())) &&
    (!source.pantry ||
      Array.isArray(source.pantry) && source.pantry.every((x) => ["salt", "pepper"].includes(x)));
}

export function parsePublishedRecipe(html: string, url: string) {
  const scripts = html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const script of scripts) {
    let data;
    try {
      data = JSON.parse(script[1]!);
    } catch {
      continue;
    }
    const records = Array.isArray(data?.["@graph"]) ? data["@graph"] : [data];
    data = records.find((r) => r?.["@type"] === "Recipe" && (r.url ?? r.mainEntityOfPage) === url);
    if (!data) continue;
    const image = Array.isArray(data.image) ? data.image[0] : data.image;
    if (typeof image !== "string") continue;
    const source = { url, image: encodeURI(image).replaceAll("%25", "%") };
    const portions = Number(
      Array.isArray(data.recipeYield) ? data.recipeYield[0] : data.recipeYield,
    );
    const minutes = Number(/^PT(\d+)M$/.exec(data.totalTime)?.[1]);
    if (
      !validSource(source) || !Number.isSafeInteger(minutes) || minutes < 1 ||
      !Number.isSafeInteger(portions) || portions < 1 ||
      typeof data.name !== "string" || !data.name.trim() ||
      !Array.isArray(data.recipeIngredient) || !data.recipeIngredient.length ||
      !data.recipeIngredient.every((v: unknown) => typeof v === "string" && v.trim()) ||
      !Array.isArray(data.recipeInstructions) || !data.recipeInstructions.length ||
      !data.recipeInstructions.every((v: { text?: string }) =>
        typeof v?.text === "string" && v.text.trim()
      )
    ) continue;
    return {
      source,
      title: data.name as string,
      ingredients: data.recipeIngredient as string[],
      steps: data.recipeInstructions.map((step: { text: string }) => step.text) as string[],
      minutes,
      portions,
    };
  }
}

export type PublishedRecipe = NonNullable<ReturnType<typeof parsePublishedRecipe>>;
export async function selectPublishedRecipes(urls: string[], request: typeof fetch = fetch) {
  const found: PublishedRecipe[] = [];
  const pending = [...new Set(urls)].filter(pageAllowed).slice(0, 40);
  const fetchRecipe = async (url: string) => {
    try {
      const response = await request(url, { signal: AbortSignal.timeout(6000), redirect: "error" });
      if (!response.ok) return;
      const recipe = parsePublishedRecipe(await response.text(), url);
      if (!recipe) return;
      const photo = await request(recipe.source.image, {
        method: "HEAD",
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
      if (photo.ok && /^image\/(jpeg|png)\b/i.test(photo.headers.get("content-type") ?? "")) {
        found.push(recipe);
      }
    } catch {
      // A missing source cannot supply either a recipe or a photo.
    }
  };
  while (pending.length) {
    await Promise.all(pending.splice(0, 4).map(fetchRecipe));
  }
  return found;
}
