import { randomUUID } from "node:crypto";

const recipes = new Map();

export function getAll({ difficulty, maxTime } = {}) {
  return [...recipes.values()]
    .filter((r) => (!difficulty || r.difficulty === difficulty) && (!maxTime || r.cookingTimeMinutes <= maxTime))
    .reverse();
}

export function getById(id) {
  return recipes.get(id);
}

export function create(input) {
  const now = new Date();
  const recipe = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
  recipes.set(recipe.id, recipe);
  return recipe;
}

export function remove(id) {
  return recipes.delete(id);
}
