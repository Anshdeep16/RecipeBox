// Application state and helpers
const PAGE_SIZE = 8;
const QUICK_INGREDIENTS = ["egg", "tomato", "rice", "garlic", "onion", "pasta", "cheese", "chicken"];
const databaseURL = (window.RECIPE_BOX_DATABASE_URL || "").trim().replace(/\/+$/, "");
const hasFirebase = Boolean(databaseURL);

const state = {
  recipes: [],
  pantry: readStorage("recipe-box-pantry", []),
  favourites: readStorage("recipe-box-favourites", []),
  visible: PAGE_SIZE,
  visibleSaved: PAGE_SIZE,
  savedQuery: "",
  sort: "match",
  status: "loading",
  error: "",
  currentRecipe: null,
  detailOrigin: "find",
  servings: 2,
  checked: new Set()
};

const $ = (id) => document.getElementById(id);
const make = (tag, className = "", content = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== "") node.textContent = content;
  return node;
};

function readStorage(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return Array.isArray(value) ? [...new Set(value.filter(v => typeof v === "string"))] : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { }
}

const aliases = {
  eggs: "egg", tomatoes: "tomato", onions: "onion", potatoes: "potato",
  mushrooms: "mushroom", carrots: "carrot", bananas: "banana", lemons: "lemon",
  limes: "lime", avocados: "avocado", tortillas: "tortilla", peppers: "bell pepper",
  "bell peppers": "bell pepper", capsicum: "bell pepper", chickpea: "chickpeas",
  lentil: "lentils", noodle: "pasta", noodles: "pasta", spaghetti: "pasta",
  "cooked rice": "rice", "white rice": "rice", "brown rice": "rice",
  "olive oil": "oil", "vegetable oil": "oil", "neutral oil": "oil",
  "rolled oats": "oats", "red onion": "onion", "yellow onion": "onion",
  "chicken breast": "chicken", "chicken breasts": "chicken",
  "cherry tomatoes": "tomato", "baby spinach": "spinach",
  "greek yogurt": "yogurt", yoghurt: "yogurt", "black bean": "black beans"
};

function normalizeIngredient(value) {
  const name = String(value ?? "").toLowerCase().trim().replace(/\s+/g, " ");
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}

function label(value) {
  return String(value).replace(/^./, first => first.toUpperCase());
}

function list(value) {
  if (Array.isArray(value)) return value;
  return value && typeof value === "object" ? Object.values(value) : [];
}

function text(value, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function validNumber(value, fallback = null) {
  if (value === "" || value == null || typeof value === "boolean") return fallback;
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : fallback;
}

function safeImage(value) {
  if (!text(value)) return "";
  try {
    const url = new URL(value, document.baseURI);
    if (url.protocol === "https:" || (url.origin === location.origin && url.protocol === "http:")) return url.href;
  } catch { }
  return "";
}

function normalizeRecipes(payload) {
  // Local data is under "recipes"; the Firebase returns data directly.
  const records = payload?.recipes ?? payload;
  if (!records || typeof records !== "object") return [];
  return Object.entries(records).flatMap(([id, item], index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const ingredients = list(item.ingredients).flatMap(entry => {
      if (typeof entry === "string" && entry.trim()) return [{ name: entry.trim(), amount: null, unit: "" }];
      if (!entry || typeof entry !== "object" || !text(entry.name)) return [];
      return [{ name: text(entry.name), amount: validNumber(entry.amount), unit: text(entry.unit) }];
    });
    return [{
      id,
      title: text(item.title, "Untitled recipe"),
      time: validNumber(item.time),
      difficulty: text(item.difficulty, "Difficulty unavailable"),
      servings: Math.max(1, Math.round(validNumber(item.servings, 2))),
      tags: list(item.tags).filter(tag => typeof tag === "string" && tag.trim()),
      ingredients,
      steps: list(item.steps).filter(step => typeof step === "string" && step.trim()),
      image: safeImage(item.image),
      order: validNumber(item.order, index + 1)
    }];
  });
}

// Retrieve data
async function loadRecipes() {
  state.status = "loading";
  state.error = "";
  renderRoute();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const url = hasFirebase ? databaseURL + "/recipes.json" : "data/recipes.json";
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    state.recipes = normalizeRecipes(data);
    state.status = "ready";
    $("data-source").textContent = hasFirebase ? "Recipe data from Firebase" : "Local preview · Firebase not connected";
    updateIngredientOptions();
  } catch (error) {
    state.recipes = [];
    state.status = "error";
    state.error = error.name === "AbortError" ? "The connection timed out. Please try again." :
      hasFirebase ? "Check your Firebase database URL and read permissions, then try again." :
        "Start the website using a local server (such as VS Code Live Server) and try again.";
    $("data-source").textContent = "Recipe data unavailable";
    console.error("Recipe Box could not retrieve recipes:", error);
  } finally {
    clearTimeout(timeout);
    renderRoute();
  }
}

// Ingredient selection and matching
function updateIngredientOptions() {
  const ingredients = new Set(QUICK_INGREDIENTS);
  state.recipes.forEach(recipe => recipe.ingredients.forEach(item => ingredients.add(normalizeIngredient(item.name))));
  $("ingredient-options").replaceChildren(...[...ingredients].filter(Boolean).sort().map(name => {
    const option = document.createElement("option");
    option.value = name;
    return option;
  }));
}

function renderIngredients() {
  const selected = $("selected-ingredients");
  selected.replaceChildren();
  state.pantry.forEach(name => {
    const chip = make("button", "chip selected");
    chip.type = "button";
    chip.setAttribute("aria-label", "Remove " + name);
    chip.append(make("span", "", label(name)), make("span", "chip-remove", "×"));
    chip.addEventListener("click", () => removeIngredient(name));
    selected.append(chip);
  });

  const quick = $("quick-add");
  quick.replaceChildren();
  QUICK_INGREDIENTS.forEach(name => {
    const present = state.pantry.includes(name);
    const chip = make("button", "chip" + (present ? " selected" : ""), label(name) + (present ? " ✓" : " +"));
    chip.type = "button";
    chip.disabled = present;
    chip.addEventListener("click", () => addIngredients(name));
    quick.append(chip);
  });
  $("clear-ingredients").hidden = state.pantry.length === 0;
}

function addIngredients(input) {
  const items = input.split(/[,;]+/).map(normalizeIngredient).filter(Boolean);
  const next = [...new Set([...state.pantry, ...items])];
  if (next.length === state.pantry.length) {
    $("ingredient-feedback").textContent = items.length ? "Already added." : "Enter an ingredient.";
    return;
  }
  state.pantry = next;
  writeStorage("recipe-box-pantry", state.pantry);
  state.visible = PAGE_SIZE;
  $("ingredient-input").value = "";
  $("ingredient-feedback").textContent = items.map(label).join(", ") + " added.";
  renderIngredients();
  renderHome();
}

function removeIngredient(name) {
  state.pantry = state.pantry.filter(value => value !== name);
  writeStorage("recipe-box-pantry", state.pantry);
  state.visible = PAGE_SIZE;
  $("ingredient-feedback").textContent = label(name) + " removed.";
  renderIngredients();
  renderHome();
  $("ingredient-input").focus({ preventScroll: true });
}

function clearIngredients() {
  state.pantry = [];
  writeStorage("recipe-box-pantry", []);
  state.visible = PAGE_SIZE;
  $("ingredient-feedback").textContent = "All ingredients cleared.";
  renderIngredients();
  renderHome();
}

function getMatch(recipe) {
  const required = [...new Set(recipe.ingredients.map(item => normalizeIngredient(item.name)).filter(Boolean))];
  const available = required.filter(name => state.pantry.includes(name));
  const missing = required.filter(name => !state.pantry.includes(name));
  const total = required.length;
  return { have: available.length, total, percent: total ? Math.round(100 * available.length / total) : 0, missing };
}

function searchRecipes() {
  // At least one selected ingredient must match and with no ingredient selection, browse all.
  const matches = state.recipes.map(recipe => ({ recipe, match: getMatch(recipe) }))
    .filter(({ match }) => !state.pantry.length || match.have > 0);

  matches.sort((a, b) => {
    if (state.sort === "name") return a.recipe.title.localeCompare(b.recipe.title);
    if (state.sort === "time") return (a.recipe.time ?? Number.MAX_SAFE_INTEGER) - (b.recipe.time ?? Number.MAX_SAFE_INTEGER) || a.recipe.order - b.recipe.order;
    if (!state.pantry.length) return a.recipe.order - b.recipe.order;
    return b.match.percent - a.match.percent || b.match.have - a.match.have || a.recipe.order - b.recipe.order;
  });
  return matches;
}

//  Render recipe cards
function timeLabel(recipe) {
  if (recipe.time === null) return "Time unavailable";
  if (recipe.time < 60) return recipe.time + " min";
  const hours = Math.floor(recipe.time / 60);
  const mins = recipe.time % 60;
  return hours + " hr" + (mins ? " " + mins + " min" : "");
}

function foodImage(recipe) {
  const holder = make("div", "food-image");
  const fallback = make("span", "image-fallback-text", "No image found");
  if (recipe.image) {
    const img = document.createElement("img");
    img.alt = recipe.title;
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => { img.hidden = true; });
    img.src = recipe.image;
    holder.append(img);
  }
  holder.append(fallback);
  return holder;
}

function progress(match) {
  const track = make("div", "progress-track");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", String(match.percent));
  track.setAttribute("aria-label", "Ingredients matched");
  const fill = make("div", "progress-fill" + (match.total && match.have === match.total ? " full" : ""));
  fill.style.width = Math.min(100, Math.max(0, match.percent)) + "%";
  track.append(fill);
  return track;
}

function matchBadge(match) {
  if (!match.total) return make("span", "match-badge empty", "Ingredients unavailable");
  if (!state.pantry.length) return make("span", "match-badge empty", "Explore recipe");
  if (match.have === match.total) return make("span", "match-badge full", "Full match");
  return make("span", "match-badge partial", match.percent + "% match");
}

function matchCaption(match) {
  if (!match.total) return "Ingredient list unavailable";
  if (!state.pantry.length) return match.total + " ingredients";
  return match.have + " of " + match.total + " ingredients match";
}

function makeRecipeLink(recipe, className, origin) {
  const a = make("a", className);
  a.href = "#recipe/" + encodeURIComponent(recipe.id);
  a.addEventListener("click", () => { state.detailOrigin = origin; });
  return a;
}

function favouriteButton(recipe, origin) {
  const active = state.favourites.includes(recipe.id);
  const button = make("button", "heart-button", active ? "♥︎" : "♡");
  button.type = "button";
  button.dataset.favourite = recipe.id;
  button.setAttribute("aria-pressed", String(active));
  button.setAttribute("aria-label", (active ? "Remove " : "Save ") + recipe.title + (active ? " from favourites" : " to favourites"));
  button.title = active ? "Remove from favourites" : "Save to favourites";
  button.addEventListener("click", () => toggleFavourite(recipe, origin));
  return button;
}

function card(recipe, match, origin) {
  const item = make("article", "recipe-card");
  item.dataset.recipeId = recipe.id;
  const imageLink = makeRecipeLink(recipe, "card-image-link", origin);
  imageLink.setAttribute("aria-label", "View " + recipe.title);
  imageLink.append(foodImage(recipe), matchBadge(match));

  const body = make("div", "card-body");
  const titleRow = make("div", "card-title-row");
  const titleLink = makeRecipeLink(recipe, "card-title-link", origin);
  const title = make("h3", "card-title", recipe.title);
  title.title = recipe.title;
  titleLink.append(title);
  titleRow.append(titleLink, favouriteButton(recipe, origin));
  const information = make("p", "card-meta", timeLabel(recipe) + " · " + recipe.difficulty);
  const matchLine = make("div", "match-block");
  matchLine.append(progress(match), make("p", "match-caption", matchCaption(match)));
  body.append(titleRow, information, matchLine);
  item.append(imageLink, body);
  return item;
}

function skeletons(grid) {
  grid.replaceChildren();
  for (let i = 0; i < 8; i++) {
    const skeleton = make("div", "skeleton");
    skeleton.setAttribute("aria-hidden", "true");
    skeleton.append(make("div"), make("div"), make("div"));
    grid.append(skeleton);
  }
}

function emptyState(container, heading, description, actionLabel, action, symbol = "") {
  const box = make("div", "empty-state");
  if (symbol) box.append(make("div", "empty-symbol", symbol));
  box.append(make("h2", "", heading), make("p", "", description));
  if (action) {
    const button = make("button", "button button-primary", actionLabel);
    button.type = "button";
    button.addEventListener("click", action);
    box.append(button);
  }
  container.replaceChildren(box);
}

function showLoadError(container) {
  emptyState(container, "Couldn't load recipes", state.error, "Try again", loadRecipes);
}

function renderHome() {
  const grid = $("recipe-grid");
  const status = $("home-status");
  grid.replaceChildren();
  status.replaceChildren();
  $("home-pagination").hidden = true;
  $("few-results-action").hidden = true;

  if (state.status === "loading") {
    $("results-count").textContent = "Loading recipes…";
    skeletons(grid);
    return;
  }
  if (state.status === "error") {
    $("results-count").textContent = "Recipes unavailable";
    showLoadError(status);
    return;
  }

  const matches = searchRecipes();
  const count = matches.length;
  $("results-count").textContent = count + " " + (count === 1 ? "recipe found" : "recipes found");
  if (count === 0) {
    if (!state.recipes.length) {
      emptyState(status, "No recipes in the library yet", "Once recipes are added to the database, they'll appear here.", "Refresh recipes", loadRecipes);
    } else {
      emptyState(status, "No match found", "Try different ingredients or clear your selection.", "Clear ingredients", clearIngredients);
    }
    return;
  }

  const shown = matches.slice(0, state.visible);
  grid.append(...shown.map(({ recipe, match }) => card(recipe, match, "find")));
  if (count === 1 && state.pantry.length) {
    const note = make("div", "few-note");
    note.append(make("h3", "", "Only one match"), make("p", "", "Try adding more ingredients to discover additional recipes."));
    grid.append(note);
    $("few-results-action").hidden = false;
  }

  $("home-pagination").hidden = count <= PAGE_SIZE;
  $("load-more").hidden = shown.length >= count;
  $("shown-count").textContent = "Showing " + shown.length + " of " + count + " recipes";
}

// Save and display favourite.
let toastTimer;
function toast(message) {
  const element = $("toast");
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 2600);
}

function toggleFavourite(recipe, origin) {
  const exists = state.favourites.includes(recipe.id);
  state.favourites = exists ? state.favourites.filter(id => id !== recipe.id) : [...state.favourites, recipe.id];
  writeStorage("recipe-box-favourites", state.favourites);
  updateFavouriteCount();
  toast(exists ? "Removed from favourites." : "Saved to favourites!");
  if (origin === "detail") {
    updateDetailSave(recipe);
  } else {
    if (origin === "favourites") renderFavourites();
    else renderHome();
    const button = [...document.querySelectorAll("[data-favourite]")].find(node =>
      node.dataset.favourite === recipe.id && node.closest("section")?.hidden === false);
    button?.focus({ preventScroll: true });
  }
}

function updateFavouriteCount() {
  const n = state.favourites.filter(id => state.recipes.some(recipe => recipe.id === id)).length;
  $("favourite-count").textContent = String(n);
  $("favourite-count").hidden = n === 0;
}

function renderFavourites() {
  const grid = $("saved-grid");
  const status = $("saved-status");
  grid.replaceChildren();
  status.replaceChildren();
  $("saved-pagination").hidden = true;

  if (state.status === "loading") {
    $("saved-count").textContent = "Loading favourites…";
    skeletons(grid);
    return;
  }
  if (state.status === "error") {
    $("saved-count").textContent = "Recipes unavailable";
    showLoadError(status);
    return;
  }

  const saved = [...state.favourites].reverse().map(id => state.recipes.find(recipe => recipe.id === id)).filter(Boolean);

  // Search saved recipes 
  const terms = state.savedQuery.split(/[,;]+/).map(normalizeIngredient).filter(Boolean);
  const filtered = saved.filter(recipe => terms.every(term =>
    recipe.ingredients.some(ingredient => normalizeIngredient(ingredient.name).includes(term))
  ));
  if (!saved.length) {
    $("saved-count").textContent = "0 saved recipes";
    emptyState(status, "No saved recipes yet", "Save a recipe you want to try again. It'll appear here.", "Find recipes", () => navigate("find"), "♡");
    return;
  }
  if (terms.length && !filtered.length) {
    $("saved-count").textContent = "0 saved recipes found";
    emptyState(status, "No matching favourites", "Try a different ingredient or clear your search.", "Clear search", clearSavedSearch);
    return;
  }
  $("saved-count").textContent = filtered.length + (filtered.length === 1 ? " saved recipe" : " saved recipes") + (terms.length ? " found" : "");
  const shown = filtered.slice(0, state.visibleSaved);
  grid.append(...shown.map(recipe => card(recipe, getMatch(recipe), "favourites")));
  $("saved-pagination").hidden = shown.length >= filtered.length;
}

function updateSavedSearch() {
  state.savedQuery = $("saved-search").value.trim();
  state.visibleSaved = PAGE_SIZE;
  renderFavourites();
}

function clearSavedSearch() {
  $("saved-search").value = "";
  updateSavedSearch();
  $("saved-search").focus();
}

// Recipe detail
function quantity(value) {
  if (value === null) return "";
  const rounded = Math.round(value * 100) / 100;
  const whole = Math.floor(rounded);
  const fractional = Math.round((rounded - whole) * 100) / 100;
  const fractions = { 0.25: "¼", 0.33: "⅓", 0.5: "½", 0.67: "⅔", 0.75: "¾" };
  if (fractions[fractional]) return (whole || "") + fractions[fractional];
  return String(rounded);
}

function updateDetailSave(recipe) {
  const button = $("detail-save-button");
  if (!button) return;
  const saved = state.favourites.includes(recipe.id);
  button.textContent = saved ? "♥ Saved recipe" : "♡ Save recipe";
  button.setAttribute("aria-pressed", String(saved));
}

function updateServings(recipe) {
  $("serving-value").textContent = String(state.servings);
  $("serving-minus").disabled = state.servings <= 1;
  $("serving-plus").disabled = state.servings >= 12;

  const list = $("detail-ingredient-list");
  list.replaceChildren();
  if (!recipe.ingredients.length) {
    list.append(make("li", "small-note", "Ingredient information is unavailable."));
    return;
  }

  recipe.ingredients.forEach((ingredient, index) => {
    const line = make("li", "ingredient-line");
    const check = make("label", "ingredient-check");
    const amount = ingredient.amount === null ? "" : quantity(ingredient.amount * state.servings / recipe.servings);
    const description = label(ingredient.name) + (amount ? " × " + amount + (ingredient.unit ? " " + ingredient.unit : "") : (ingredient.unit ? " · " + ingredient.unit : ""));
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.checked.has(index);
    input.addEventListener("change", () => {
      if (input.checked) state.checked.add(index);
      else state.checked.delete(index);
    });
    check.append(input, make("span", "ingredient-amount", description));
    const available = state.pantry.includes(normalizeIngredient(ingredient.name));
    const status = !state.pantry.length ? "" : available ? "Have" : "Missing";
    line.append(check);
    if (status) line.append(make("span", "ingredient-status " + (available ? "have" : "missing"), status));
    list.append(line);
  });
}

async function shareRecipe(recipe) {
  const url = new URL(location.href);
  url.hash = "recipe/" + encodeURIComponent(recipe.id);
  const shareData = { title: recipe.title, text: "Try this recipe from Recipe Box!", url: url.href };
  try {
    if (navigator.share) {
      await navigator.share(shareData);
      return;
    }
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(url.href);
      toast("Recipe link copied.");
      return;
    }
  } catch (error) {
    if (error.name === "AbortError") return;
  }
  window.prompt("Copy this recipe link:", url.href);
}

function renderDetail(id) {
  const container = $("recipe-detail");
  container.replaceChildren();
  $("back-link").href = "#" + state.detailOrigin;
  $("back-link").textContent = state.detailOrigin === "favourites" ? "← Back to favourites" : "← Back to results";
  if (state.status === "loading") {
    emptyState(container, "Loading recipe…", "Retrieving recipe information.");
    return;
  }
  if (state.status === "error") {
    showLoadError(container);
    return;
  }
  const recipe = state.recipes.find(item => item.id === id);
  if (!recipe) {
    emptyState(container, "Recipe unavailable", "This recipe may have been removed from the database.", "Find recipes", () => navigate("find"));
    return;
  }

  if (state.currentRecipe !== id) {
    state.currentRecipe = id;
    state.servings = Math.min(12, recipe.servings);
    state.checked = new Set();
  }

  document.title = recipe.title + " — Recipe Box";
  const hero = make("div", "detail-hero");
  const image = make("div", "detail-photo");
  image.append(foodImage(recipe));

  const summary = make("div", "detail-summary");
  const title = make("h1", "detail-title", recipe.title);
  title.id = "detail-title";
  summary.append(title, make("p", "detail-meta", timeLabel(recipe) + " · " + recipe.difficulty + " · Serves " + recipe.servings));
  if (recipe.tags.length) {
    const tags = make("div", "tags");
    recipe.tags.forEach(tag => tags.append(make("span", "tag", tag)));
    summary.append(tags);
  }

  const match = getMatch(recipe);
  const matchBox = make("div", "detail-match");
  let matchTitle = "Add ingredients to check your match";
  if (!match.total) matchTitle = "Ingredient list unavailable";
  else if (state.pantry.length) matchTitle = match.have === match.total ? "You have all " + match.total + " ingredients" : "You have " + match.have + " of " + match.total + " ingredients";
  matchBox.append(make("p", "", matchTitle), progress(match));
  if (state.pantry.length && match.missing.length) matchBox.append(make("span", "match-caption", "Missing: " + match.missing.map(label).join(", ")));
  summary.append(matchBox);

  const servings = make("div", "servings");
  const minus = make("button", "square-button", "−");
  minus.id = "serving-minus";
  minus.type = "button";
  minus.setAttribute("aria-label", "Decrease servings");
  const value = make("span", "serving-value", String(state.servings));
  value.id = "serving-value";
  value.setAttribute("aria-live", "polite");
  const plus = make("button", "square-button", "+");
  plus.id = "serving-plus";
  plus.type = "button";
  plus.setAttribute("aria-label", "Increase servings");
  minus.addEventListener("click", () => { if (state.servings > 1) state.servings--; updateServings(recipe); });
  plus.addEventListener("click", () => { if (state.servings < 12) state.servings++; updateServings(recipe); });
  servings.append(make("span", "servings-label", "Servings"), minus, value, plus);
  summary.append(servings);

  const buttons = make("div", "detail-actions");
  const save = make("button", "button button-primary");
  save.id = "detail-save-button";
  save.type = "button";
  save.addEventListener("click", () => toggleFavourite(recipe, "detail"));
  const share = make("button", "button button-secondary", "Share");
  share.type = "button";
  share.addEventListener("click", () => shareRecipe(recipe));
  buttons.append(save, share);
  summary.append(buttons);
  hero.append(image, summary);

  const content = make("div", "detail-content");
  const ingredients = make("section", "ingredients-panel");
  const ingredientList = make("ul", "ingredient-list");
  ingredientList.id = "detail-ingredient-list";
  ingredients.append(make("h2", "", "Ingredients"), ingredientList);
  const steps = make("section", "steps-panel");
  steps.append(make("h2", "", "Steps"));
  const stepsList = make("ol", "steps-list");
  if (!recipe.steps.length) stepsList.append(make("li", "small-note", "Cooking instructions are not available."));
  recipe.steps.forEach((step, index) => {
    const line = make("li", "step-line");
    const number = make("span", "step-number", String(index + 1));
    number.setAttribute("aria-hidden", "true");
    line.append(number, make("p", "", step));
    stepsList.append(line);
  });
  steps.append(stepsList);
  content.append(ingredients, steps);
  const explore = make("div", "explore-row");
  const exploreLink = make("a", "button button-primary", "Explore more");
  exploreLink.href = "#find";
  explore.append(exploreLink);

  container.append(hero, content, explore);
  updateDetailSave(recipe);
  updateServings(recipe);
}

// Navigation and event listeners
function navigate(route) {
  if (location.hash === "#" + route) renderRoute();
  else location.hash = route;
}

function randomRecipe() {
  if (!state.recipes.length) {
    toast("Recipes are not available yet.");
    return;
  }
  const candidates = state.recipes.filter(recipe => recipe.id !== state.currentRecipe);
  const pool = candidates.length ? candidates : state.recipes;
  const recipe = pool[Math.floor(Math.random() * pool.length)];
  state.detailOrigin = "find";
  navigate("recipe/" + encodeURIComponent(recipe.id));
}

function renderRoute() {
  const route = location.hash.replace(/^#/, "") || "find";
  const detail = route.startsWith("recipe/");
  const favourite = route === "favourites";
  $("find-view").hidden = detail || favourite;
  $("detail-view").hidden = !detail;
  $("favourites-view").hidden = !favourite;
  const active = favourite || (detail && state.detailOrigin === "favourites") ? "favourites" : "find";
  ["find", "favourites"].forEach(name => {
    const nav = $("nav-" + name);
    nav.classList.toggle("active", active === name);
    if (active === name) nav.setAttribute("aria-current", "page");
    else nav.removeAttribute("aria-current");
  });
  updateFavouriteCount();
  $("random-button").disabled = state.status !== "ready" || !state.recipes.length;
  if (detail) {
    let id;
    try { id = decodeURIComponent(route.slice(7)); }
    catch { id = ""; }
    renderDetail(id);
  } else if (favourite) {
    document.title = "Favourites — Recipe Box";
    renderFavourites();
  } else {
    document.title = "Recipe Box — Find recipes";
    renderIngredients();
    renderHome();
  }
}

$("ingredient-form").addEventListener("submit", event => {
  event.preventDefault();
  addIngredients($("ingredient-input").value);
  $("ingredient-input").focus();
});

$("ingredient-input").addEventListener("keydown", event => {
  if (event.key === "," && event.currentTarget.value.trim()) {
    event.preventDefault();
    addIngredients(event.currentTarget.value);
  }
});

$("clear-ingredients").addEventListener("click", clearIngredients);
$("explore-more").addEventListener("click", () => {
  clearIngredients();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
$("saved-search").addEventListener("input", updateSavedSearch);
$("saved-search-form").addEventListener("submit", event => {
  event.preventDefault();
  updateSavedSearch();
});
$("recipe-sort").addEventListener("change", event => {
  state.sort = event.target.value;
  state.visible = PAGE_SIZE;
  renderHome();
});
$("load-more").addEventListener("click", () => { state.visible += PAGE_SIZE; renderHome(); });
$("load-more-saved").addEventListener("click", () => { state.visibleSaved += PAGE_SIZE; renderFavourites(); });
$("random-button").addEventListener("click", randomRecipe);
document.querySelector(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  $("main-content").focus();
});
window.addEventListener("hashchange", () => {
  renderRoute();
  // Move to the top when navigating between screens.
  window.scrollTo({ top: 0, behavior: "instant" });
});
updateIngredientOptions();
loadRecipes();
