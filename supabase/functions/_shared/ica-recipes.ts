import { allowed, type Recipe } from "./day.ts";
import { assumedPantry, type WeekInput } from "./week.ts";
import { type PublishedRecipe, selectPublishedRecipes } from "./published.ts";
import { matchIngredient } from "./catalog.ts";

type Entry = {
  slug: string;
  page?: string;
  fingerprint: string;
  title: string;
  cuisine: string;
  equipment: string[];
  ingredients: Record<string, number>;
  pantry: string[];
  waterMl?: number;
  steps: string[];
  breakfast?: boolean;
};

// Reviewed translations and single-serving quantities. The fingerprint binds each
// mapping to the publisher's exact title, ingredients, method, time and yield.
// Use the original page for the photo and skip a changed recipe until reviewed.
export const library: Entry[] = [
  {
    slug: "havregrynsgrot-730321",
    waterMl: 250,
    fingerprint: "ee91659bd2514fe666e905fb",
    title: "Oat porridge with milk",
    cuisine: "Swedish",
    equipment: ["stove"],
    breakfast: true,
    ingredients: { havregryn: 37, mjölk: 150 },
    pantry: ["salt"],
    steps: [
      "Stir the oats into water with a pinch of salt in a saucepan.",
      "Bring to a boil, then simmer gently for 2 minutes, stirring occasionally.",
      "Serve warm with milk.",
    ],
  },
  {
    slug: "grot-med-blabarsmjolk-722996",
    waterMl: 250,
    fingerprint: "1618905c0cd3a3eff302133e",
    title: "Flaxseed porridge with blueberry milk",
    cuisine: "Swedish",
    equipment: ["stove", "blender"],
    breakfast: true,
    ingredients: { havregryn: 37, linfrö: 10, blåbär: 30, mjölk: 200 },
    pantry: ["salt"],
    steps: [
      "Combine oats, flaxseed, water and a pinch of salt. Bring to a boil and simmer gently, stirring now and then.",
      "Blend the blueberries with the milk, saving a few berries.",
      "Pour the blueberry milk over the porridge and scatter the reserved berries on top.",
    ],
  },
  {
    slug: "applig-mellisgrot-714023",
    waterMl: 150,
    fingerprint: "e18ee191c501445c3576559d",
    title: "Apple juice porridge",
    cuisine: "Swedish",
    equipment: ["stove"],
    breakfast: true,
    ingredients: { havregryn: 37, äppeljuice: 100, mjölk: 150 },
    pantry: ["salt"],
    steps: [
      "Put the oats, apple juice, water and a pinch of salt in a saucepan.",
      "Bring to a boil and cook gently for 4 minutes, stirring occasionally.",
      "Serve with milk.",
    ],
  },
  {
    slug: "grot-med-morotsjuice-och-lingon-719870",
    waterMl: 150,
    fingerprint: "85444f63a5e5c98207e43695",
    title: "Carrot porridge with lingonberries",
    cuisine: "Swedish",
    equipment: ["stove"],
    breakfast: true,
    ingredients: { havregryn: 37, morotsjuice: 100, lingon: 30, mjölk: 150 },
    pantry: ["salt"],
    steps: [
      "Mix the oats, carrot juice, water and salt in a saucepan.",
      "Bring to a boil and simmer gently for 5 minutes, stirring as it cooks.",
      "Serve with lingonberries and milk.",
    ],
  },
  {
    slug: "havresmoothie-376548",
    fingerprint: "8d58aaa7751cfe9c1eb77214",
    title: "Banana and apricot oat smoothie",
    cuisine: "Swedish",
    equipment: ["blender"],
    breakfast: true,
    ingredients: { havredryck: 200, banan: 120, aprikos: 175, havregryn: 10 },
    pantry: [],
    steps: ["Blend the oat drink, banana, apricots and oats until smooth.", "Serve cold."],
  },
  {
    slug: "blabarssmoothie-med-kvarg-719931",
    fingerprint: "c1ea509b8c8a3bd577460980",
    title: "Blueberry and quark smoothie",
    cuisine: "Swedish",
    equipment: ["blender"],
    breakfast: true,
    ingredients: { äppeljuice: 175, "laktosfri kvarg": 62.5, "frysta blåbär": 62.5 },
    pantry: [],
    steps: [
      "Blend the apple juice, lactose-free quark and frozen blueberries until smooth.",
      "Pour into a glass.",
    ],
  },
  {
    slug: "laktosfri-chokladsmoothie-med-banan-och-havregryn-728789",
    fingerprint: "65494b8297ea9631158105a9",
    title: "Chocolate banana oat smoothie",
    cuisine: "Swedish",
    equipment: ["blender"],
    breakfast: true,
    ingredients: { banan: 60, "laktosfri chokladdryck": 250, havregryn: 9.25 },
    pantry: [],
    steps: [
      "Peel and slice the banana.",
      "Blend the banana, oats and lactose-free chocolate drink until smooth.",
    ],
  },
  {
    slug: "potatis-och-kikartsgryta-med-tomater-400208",
    waterMl: 25,
    fingerprint: "0cb1e7032448247fa9d64281",
    title: "Chickpea and potato stew with tomatoes",
    cuisine: "Indian",
    equipment: ["stove"],
    ingredients: {
      potatis: 75,
      kikärtor: 120,
      "gul lök": 40,
      tomat: 94,
      olivolja: 5,
      "garam masala": .5,
      gurkmeja: .6,
      ingefära: 1.5,
      persilja: 3,
    },
    pantry: ["salt"],
    steps: [
      "Peel and boil the potatoes until tender. Drain, let them steam dry and cut into chunks. Rinse and drain the chickpeas.",
      "Finely chop the onion and dice the tomatoes. Fry the onion in oil until lightly golden. Stir in the garam masala, turmeric and grated ginger.",
      "Add the tomatoes and let them soften. Loosen with water, then stir in the potatoes and chickpeas.",
      "Simmer for 5 minutes, season with salt and finish with chopped parsley.",
    ],
  },
  {
    slug: "kikartsgryta-med-ris-723868",
    waterMl: 25,
    fingerprint: "88bb39e026b1bc54c5ab6a3c",
    title: "Coconut chickpea curry with rice",
    cuisine: "Indian",
    equipment: ["stove"],
    ingredients: {
      ris: 75,
      kikärtor: 57.5,
      "gul lök": 27.5,
      morot: 50,
      olivolja: 3.75,
      curry: 1.5,
      spiskummin: .5,
      vitlök: 1.5,
      kokosmjölk: 100,
      grönsaksbuljong: 2.5,
      majsstärkelse: 1,
      plommontomat: 62.5,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Cook the rice according to the packet. Rinse and drain the chickpeas.",
      "Roughly chop the onion and slice the carrots. Fry both in oil with curry powder, cumin and crushed garlic.",
      "Stir in the chickpeas, coconut milk, water and crumbled stock cube. Bring to a boil.",
      "Mix the cornflour with cold water, stir it in and simmer for 5 minutes.",
      "Add chopped tomatoes, season with salt and pepper and serve with the rice.",
    ],
  },
  {
    slug: "pasta-pomodoro-723908",
    fingerprint: "1f59decdfd0010c95e955245",
    title: "Pasta pomodoro with basil pesto",
    cuisine: "Italian",
    equipment: ["stove"],
    ingredients: {
      pasta: 80,
      "gul lök": 27.5,
      olivolja: 1.875,
      vitlök: 1.5,
      "krossade tomater": 100,
      basilikapesto: 12.5,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Cook the pasta as directed on the packet.",
      "Soften the chopped onion in olive oil. Crush in the garlic, add salt and cook briefly.",
      "Stir in the crushed tomatoes and pepper. Simmer for 10 minutes, then stir in the pesto.",
      "Taste for seasoning and serve with the drained pasta.",
    ],
  },
  {
    slug: "laxgratang-med-broccoli-724761",
    fingerprint: "352419103927c17a582e671c",
    title: "Sweet chilli salmon with broccoli and rice",
    cuisine: "Swedish",
    equipment: ["stove", "oven"],
    ingredients: {
      ris: 75,
      "lätt crème fraiche": 50,
      "sweet chili": 7.5,
      lax: 125,
      broccoli: 62.5,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Thaw the salmon, preheat the oven to 225°C and cook the rice as directed on the packet.",
      "Mix the crème fraîche and sweet chilli sauce. Season with salt and pepper.",
      "Spread the mixture over the salmon in an oven dish. Bake on the middle shelf until the centre reaches 54°C.",
      "Divide the broccoli into florets. Peel and slice the stalk. Boil in salted water until just tender.",
      "Serve the salmon with broccoli and rice.",
    ],
  },
  {
    slug: "stekt-lax-med-broccoli-726239",
    fingerprint: "12993be55161c1da32b30684",
    title: "Pan-fried salmon with broccoli and pepper pesto",
    cuisine: "Swedish",
    equipment: ["stove"],
    ingredients: {
      potatis: 225,
      "crème fraiche": 50,
      "pesto paprika": 11.25,
      broccoli: 62.5,
      lax: 125,
      olivolja: 2.5,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Thaw the salmon if frozen. Boil the potatoes in a large pot.",
      "Stir the pepper pesto into the crème fraîche and season with salt and pepper.",
      "Cut up the broccoli, including the stalk. Add it to the pot when the potatoes are tender and boil for 4 minutes.",
      "Fry the salmon in oil until its centre reaches 54°C. Season and serve with the vegetables and sauce.",
    ],
  },
  {
    slug: "potatis-och-morotssoppa-med-broccoli-559761",
    fingerprint: "e54f5a84310d18c466cb94a0",
    title: "Potato and carrot soup with broccoli",
    cuisine: "Swedish",
    equipment: ["stove", "blender"],
    ingredients: {
      potatis: 125,
      morot: 49,
      purjolök: 50,
      broccoli: 62.5,
      grönsaksbuljong: 7.5,
      timjan: .5,
      matyoghurt: 25,
      fullkornsbröd: 40,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Peel the potatoes and carrots. Wash the leek and broccoli. Chop the vegetables, keeping the broccoli florets apart.",
      "Bring the stock to a boil. Add the vegetables except the florets and cook covered until soft.",
      "Blend the soup coarsely. Season with thyme, salt and pepper, then add the florets and cook until tender.",
      "Serve with yoghurt and wholegrain bread.",
    ],
  },
  {
    slug: "kokt-torsk-i-dillsas-725003",
    fingerprint: "4b8d3cef2fa2932b9a3dfbc4",
    title: "Cod in dill sauce with peas and potatoes",
    cuisine: "Swedish",
    equipment: ["stove"],
    ingredients: {
      potatis: 225,
      "crème fraiche": 50,
      fiskbuljong: 2.5,
      mjölk: 25,
      torsk: 150,
      "gröna ärtor": 75,
      dill: 1,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Thaw the cod and peas if frozen. Boil the potatoes.",
      "Bring the crème fraîche, fish stock and milk to a boil in a frying pan.",
      "Add the fish and peas. Simmer gently until the centre of the fish reaches 56°C. Season with salt and pepper.",
      "Scatter chopped dill over the fish and serve with the potatoes.",
    ],
  },
  {
    slug: "kramig-fisksoppa-med-potatis-335611",
    fingerprint: "3e45825d401ead72fcabb867",
    title: "Creamy cod and potato soup",
    cuisine: "Swedish",
    equipment: ["stove", "blender"],
    ingredients: {
      fiskbuljong: 6.25,
      potatis: 150,
      morot: 32.5,
      vispgrädde: 50,
      citron: 7.5,
      torsk: 125,
      dill: 2,
      bröd: 40,
      ost: 20,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Bring the fish stock to a boil. Peel and dice the potatoes and carrots. Cook covered in the stock until tender.",
      "Blend the vegetables. Add the cream, salt, pepper and lemon juice.",
      "Cut the cod into small cubes and poach in the soup until cooked through.",
      "Top with chopped dill and serve with bread and cheese.",
    ],
  },
  {
    slug: "tofu-stroganoff-728908",
    fingerprint: "cbdb35e66ac49bfd65bcac16",
    title: "Tofu stroganoff with rice",
    cuisine: "Swedish",
    equipment: ["stove"],
    ingredients: {
      ris: 75,
      tofu: 135,
      "gul lök": 27.5,
      smör: 7.5,
      vispgrädde: 75,
      tomatpuré: 7.5,
      dijonsenap: 3.75,
      timjan: .25,
      persilja: 3,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Cook the rice as directed on the packet. Cut the tofu into strips and finely chop the onion.",
      "Soften the onion in butter, then add the tofu and fry briefly.",
      "Add the cream, tomato purée, mustard and thyme. Simmer gently for 5–10 minutes. Season with salt and pepper.",
      "Serve over the rice with chopped parsley.",
    ],
  },
  {
    slug: "pasta-med-kramig-broccoli-715181",
    fingerprint: "c8a545303cad8ef6f1b7dcd7",
    title: "Creamy broccoli pasta with thyme",
    cuisine: "Italian",
    equipment: ["stove"],
    ingredients: {
      broccoli: 106.25,
      pasta: 80,
      purjolök: 25,
      timjan: 1,
      olivolja: 3.75,
      "crème fraiche": 37.5,
      mjölk: 12.5,
      parmesan: 11.25,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Thaw the broccoli and cook the pasta according to the packet.",
      "Wash and shred the leek. Chop the thyme finely. Fry the leek in olive oil, then add the broccoli and sauté briefly.",
      "Stir in the thyme, crème fraîche and milk. Season and simmer for 3 minutes.",
      "Toss the hot pasta with the sauce and parmesan. Serve immediately.",
    ],
  },
  {
    slug: "indisk-rod-linsdal-masoor-daal-729015",
    waterMl: 175,
    fingerprint: "299a738af31ab42a7efcaea4",
    title: "Masoor dal with rice",
    cuisine: "Indian",
    equipment: ["stove"],
    ingredients: {
      "röda linser": 56.25,
      gurkmeja: .375,
      ris: 75,
      "gul lök": 27.5,
      vitlök: 3,
      ingefära: 1.5,
      olivolja: 7.5,
      "krossade tomater": 25,
      spiskummin: .5,
      chilipulver: .3,
      "malen koriander": .5,
      "garam masala": .5,
    },
    pantry: ["salt"],
    steps: [
      "Rinse the lentils. Cover with water and turmeric and simmer under a lid until soft. Cook the rice separately.",
      "Finely chop the onion and garlic and grate the ginger. Fry in oil until the onion softens.",
      "Add the crushed tomatoes and cook until they deepen in colour.",
      "Stir in cumin, chilli, ground coriander and garam masala. Cook briefly, then stir into the lentils.",
      "Season with salt and serve with the rice.",
    ],
  },
  {
    slug: "linssoppa-med-tomat-541439",
    waterMl: 275,
    fingerprint: "853e0dc69346532f4ad3484a",
    title: "Red lentil and tomato soup",
    cuisine: "Swedish",
    equipment: ["stove"],
    ingredients: {
      "gul lök": 27.5,
      olivolja: 3.75,
      vitlök: 1.5,
      timjan: .125,
      tomatpuré: 7.5,
      basilika: .25,
      paprikapulver: 1,
      grönsaksbuljong: 6.25,
      lagerblad: .1,
      "röda linser": 37.5,
      "krossade tomater": 97.5,
      rödvinsvinäger: 1.875,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Chop the onion and sauté it in oil in a saucepan.",
      "Crush in the garlic. Stir in the tomato purée, thyme, basil and paprika.",
      "Add crumbled stock cubes, bay leaf, dried lentils, crushed tomatoes and water.",
      "Simmer until the lentils are soft. Season with vinegar, salt and pepper.",
    ],
  },
  {
    slug: "enkel-morotssoppa-724344",
    waterMl: 75,
    fingerprint: "388938d84e983c60dd5c135b",
    title: "Carrot and ginger soup",
    cuisine: "Swedish",
    equipment: ["stove", "blender"],
    ingredients: {
      morot: 65,
      "krossade tomater": 100,
      grönsaksbuljong: 2.5,
      ingefära: 1.5,
      "crème fraiche": 25,
      honung: 5,
      chiliflakes: .25,
    },
    pantry: ["salt"],
    steps: [
      "Peel and slice the carrots. Add to a pot with the tomatoes, water, stock cube, grated ginger, crème fraîche and honey.",
      "Bring to a boil and simmer until the carrots are tender.",
      "Blend until smooth, season with salt and sprinkle with chilli flakes.",
    ],
  },
  {
    slug: "kikartscurry-med-potatis-533839",
    fingerprint: "1a72b02a80df0e734f0beba1",
    title: "Potato and chickpea tikka masala",
    cuisine: "Indian",
    equipment: ["stove"],
    ingredients: {
      "gul lök": 27.5,
      morot: 25,
      olivolja: 3.75,
      "hela tomater": 100,
      potatis: 100,
      kikärtor: 60,
      "tikka masala sås": 52.5,
      citron: 25,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Sauté the chopped onion and sliced carrot in oil.",
      "Add the tinned tomatoes, cooked diced potatoes and drained chickpeas. Simmer gently for 10 minutes.",
      "Stir in the tikka masala sauce and cook for another 5 minutes.",
      "Finish with lemon zest and juice, salt and pepper.",
    ],
  },
  {
    slug: "kramig-spenat-och-kikartsgryta-med-tomat-724960",
    waterMl: 12.5,
    fingerprint: "b1b6cfa7fbf2ff9429967cb1",
    title: "Creamy spinach and chickpea curry",
    cuisine: "Indian",
    equipment: ["stove"],
    ingredients: {
      ris: 75,
      kikärtor: 115,
      bladspenat: 50,
      olivolja: 7.5,
      vitlök: 1.5,
      chilipulver: .25,
      curry: .75,
      tomatpuré: 7.5,
      vitvinsvinäger: 1.25,
      vispgrädde: 62.5,
      grönsaksbuljong: 1.25,
      körsbärstomat: 62.5,
      salladslök: 15.625,
    },
    pantry: ["salt", "pepper"],
    steps: [
      "Cook the rice according to the packet. Rinse and drain the chickpeas.",
      "Sauté the spinach in olive oil. Crush in the garlic, then stir in chilli powder, curry powder and tomato purée.",
      "Add vinegar, cream, water, crumbled stock cube and chickpeas. Simmer for 5 minutes and season with salt and pepper.",
      "Halve the tomatoes and slice the spring onions. Serve with the curry and rice.",
    ],
  },
  {
    slug: "pesto-spaghetti-tomatoes",
    page: "https://carbgirl.com/pesto-spaghetti-tomatoes/",
    fingerprint: "1c175a480d6f88bbbde68075",
    title: "Pesto spaghetti with roasted tomatoes",
    cuisine: "Italian",
    equipment: ["stove"],
    ingredients: { pasta: 127.5, basilikapesto: 30, plommontomat: 120, olivolja: 15 },
    pantry: ["salt"],
    steps: [
      "Cook the spaghetti in salted water until al dente. Save some cooking water before draining.",
      "Halve the tomatoes and sauté in olive oil over medium-high heat with a pinch of salt until softened.",
      "Stir a little reserved water into the pesto to make a creamy sauce. Toss with the spaghetti and top with the tomatoes.",
    ],
  },
  {
    slug: "3-ingredient-one-pot-vegan-pesto-pasta",
    page: "https://earthtoveg.com/3-ingredient-one-pot-vegan-pesto-pasta/",
    fingerprint: "3d917c7b94f079919d8c88a4",
    title: "One-pot vegan pesto pasta with broccoli",
    cuisine: "Italian",
    equipment: ["stove"],
    ingredients: { pasta: 85, broccoli: 90, "vegansk pesto": 60 },
    waterMl: 237,
    pantry: ["salt"],
    steps: [
      "Bring the dry pasta and water to a boil in a covered pot. Lower the heat and stir occasionally.",
      "After 5 minutes, stir in the broccoli florets. Cover and simmer until the pasta is tender.",
      "Take the pot off the heat, stir in vegan pesto and season with salt.",
    ],
  },
  {
    slug: "spaghetti-aglio-e-olio",
    page: "https://www.insidetherustickitchen.com/spaghetti-aglio-e-olio/",
    fingerprint: "6bcfc969294fd9b3b52e9200",
    title: "Spaghetti aglio e olio",
    cuisine: "Italian",
    equipment: ["stove"],
    ingredients: { pasta: 100, vitlök: 3, "röd chili": 3.75, olivolja: 18.75 },
    pantry: ["salt"],
    steps: [
      "Boil the spaghetti in salted water until al dente. Slice the garlic and finely chop the chilli.",
      "Warm the oil in a pan over medium-low heat. Add the garlic and chilli and cook gently until fragrant, keeping the garlic pale.",
      "Drain the spaghetti, reserving a little cooking water. Toss with the garlic oil, a splash of that water and a pinch of salt.",
      "Serve with a drizzle of olive oil.",
    ],
  },
];

export function recipeUrl(entry: Entry) {
  return entry.page ?? "https://www.ica.se/recept/" + entry.slug + "/";
}

export async function fingerprint(recipe: PublishedRecipe) {
  const values = [
    recipe.title,
    recipe.ingredients,
    recipe.steps,
    recipe.minutes,
    String(recipe.portions),
  ];
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(values)),
  );
  return Array.from(new Uint8Array(hash).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
}

const englishLabels: Record<string, string> = {
  "röd chili": "red chilli",
  "vegansk pesto": "vegan pesto",
  havregryn: "oats",
  mjölk: "milk",
  linfrö: "flaxseed",
  blåbär: "blueberries",
  äppeljuice: "apple juice",
  morotsjuice: "carrot juice",
  lingon: "lingonberries",
  havredryck: "oat drink",
  banan: "banana",
  aprikos: "apricots",
  "laktosfri kvarg": "lactose-free quark",
  "frysta blåbär": "frozen blueberries",
  "laktosfri chokladdryck": "lactose-free chocolate drink",
  potatis: "potatoes",
  kikärtor: "drained chickpeas",
  "gul lök": "onion",
  tomat: "tomato",
  olivolja: "olive oil",
  gurkmeja: "turmeric",
  ingefära: "ginger",
  persilja: "parsley",
  ris: "dry rice",
  morot: "carrot",
  curry: "curry powder",
  spiskummin: "ground cumin",
  vitlök: "garlic",
  kokosmjölk: "coconut milk",
  grönsaksbuljong: "vegetable stock cube",
  majsstärkelse: "cornflour",
  plommontomat: "plum tomatoes",
  pasta: "dry pasta",
  "krossade tomater": "crushed tomatoes",
  basilikapesto: "basil pesto",
  "lätt crème fraiche": "light crème fraîche",
  "sweet chili": "sweet chilli sauce",
  lax: "salmon",
  "crème fraiche": "crème fraîche",
  "pesto paprika": "pepper pesto",
  purjolök: "leek",
  timjan: "thyme",
  matyoghurt: "cooking yoghurt",
  fullkornsbröd: "wholegrain bread",
  fiskbuljong: "fish stock cube",
  torsk: "cod",
  "gröna ärtor": "green peas",
  vispgrädde: "cream",
  citron: "lemon",
  bröd: "bread",
  ost: "cheese",
  smör: "butter",
  tomatpuré: "tomato purée",
  dijonsenap: "Dijon mustard",
  "röda linser": "dry red lentils",
  chilipulver: "chilli powder",
  "malen koriander": "ground coriander",
  basilika: "basil",
  paprikapulver: "paprika",
  lagerblad: "bay leaf",
  rödvinsvinäger: "red wine vinegar",
  honung: "honey",
  chiliflakes: "chilli flakes",
  "hela tomater": "tinned tomatoes",
  "tikka masala sås": "tikka masala sauce",
  bladspenat: "spinach",
  vitvinsvinäger: "white wine vinegar",
  körsbärstomat: "cherry tomatoes",
  salladslök: "spring onions",
};
const inMillilitres = new Set([
  "mjölk",
  "olivolja",
  "äppeljuice",
  "morotsjuice",
  "havredryck",
  "laktosfri chokladdryck",
  "kokosmjölk",
  "vispgrädde",
  "rödvinsvinäger",
  "vitvinsvinäger",
  "sweet chili",
]);
const swedishNames: Record<string, RegExp> = {
  havregryn: /^havregryn\b/i,
  mjölk: /^mjölk\b/i,
  potatis: /^potatis rå$/i,
  lax: /^lax odlad\b/i,
  ris: /^ris basmati okokt$/i,
  pasta: /^pasta okokt$/i,
  tofu: /^tofu fast$/i,
  broccoli: /^broccoli frysvara$/i,
  torsk: /^torsk rå$/i,
  kikärtor: /^kikärtor konserv\./i,
  "gul lök": /^lök gul$/i,
  plommontomat: /^plommontomater\b/i,
};

export async function publishedMenu(input: Omit<WeekInput, "days">, request: typeof fetch = fetch) {
  const pantry = assumedPantry(input.profile, input.stock);
  const ready = new Map<string, { entry: Entry; ingredients: Recipe["ingredients"] }>();
  for (const entry of library) {
    if (
      entry.equipment.some((x) => !input.profile.equipment.includes(x)) ||
      entry.pantry.some((x) => !pantry.has(x)) ||
      input.profile.exclusions.some((x) => entry.pantry.includes(x.toLowerCase()))
    ) continue;
    const ingredients: Recipe["ingredients"] = [];
    for (const [name, amount] of Object.entries(entry.ingredients)) {
      const match = matchIngredient(input.catalog, name);
      const products = match.length
        ? match
        : input.catalog.filter((p) =>
          swedishNames[name]?.test(p.name) || swedishNames[name]?.test(p.pack?.name ?? "")
        );
      const item = products[0];
      if (
        !item || products.length !== 1 || item.basis !== "raw" ||
        item.unit !== (inMillilitres.has(name) ? "ml" : "g") || !allowed(input.profile, item)
      ) break;
      ingredients.push({ id: item.id, amount });
    }
    if (ingredients.length === Object.keys(entry.ingredients).length) {
      ready.set(recipeUrl(entry), { entry, ingredients });
    }
  }
  const sources = await selectPublishedRecipes([...ready.keys()], request);
  const recipes: Recipe[] = [];
  for (const source of sources) {
    const { entry, ingredients } = ready.get(source.source.url)!;
    if (await fingerprint(source) !== entry.fingerprint) continue;
    const slots = entry.breakfast ? ["breakfast", "snacks"] : ["lunch", "dinner"];
    for (const meal of slots) {
      recipes.push({
        meal,
        ingredients,
        title: entry.title,
        cuisine: entry.cuisine,
        equipment: entry.equipment,
        source: {
          ...source.source,
          pantry: entry.pantry,
          waterMl: entry.waterMl,
          labels: Object.keys(entry.ingredients).map((name) => englishLabels[name] ?? name),
        },
        steps: entry.steps.map((text) => ({
          text,
          heat: "off",
          minutes: source.minutes / entry.steps.length,
        })),
      });
    }
  }
  return recipes;
}
