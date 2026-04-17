import assert from "node:assert/strict";
import test from "node:test";

import { calculateTotals, filterProducts, validateCheckoutForm } from "./logic.mjs";

const sampleProducts = [
  {
    id: "1",
    name: "Alpha Food",
    category: "dogs",
    brand: "BrandA",
    price: 19,
    rating: 4.2,
    tags: ["meal"],
    featured: false
  },
  {
    id: "2",
    name: "Beta Toy",
    category: "dogs",
    brand: "BrandB",
    price: 30,
    rating: 4.8,
    tags: ["toy", "play"],
    featured: true
  },
  {
    id: "3",
    name: "Cat Bed",
    category: "cats",
    brand: "BrandC",
    price: 60,
    rating: 4.5,
    tags: ["sleep"],
    featured: false
  }
];

test("filterProducts applies category, search, and sort", () => {
  const result = filterProducts(sampleProducts, {
    query: "toy",
    category: "dogs",
    priceBand: "all",
    sortBy: "rating-desc"
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].id, "2");
});

test("filterProducts applies price bands", () => {
  const under20 = filterProducts(sampleProducts, {
    query: "",
    category: "all",
    priceBand: "under-20",
    sortBy: "recommended"
  });

  assert.deepEqual(
    under20.map((item) => item.id),
    ["1"]
  );
});

test("calculateTotals computes free shipping threshold and express add-on", () => {
  const standard = calculateTotals(sampleProducts, { 1: 1, 2: 1 }, "standard");
  assert.equal(standard.subtotal, 49);
  assert.equal(standard.shipping, 6.99);

  const freeShipping = calculateTotals(sampleProducts, { 2: 2 }, "standard");
  assert.equal(freeShipping.subtotal, 60);
  assert.equal(freeShipping.shipping, 0);

  const express = calculateTotals(sampleProducts, { 2: 2 }, "express");
  assert.equal(express.shipping, 5);
});

test("validateCheckoutForm returns errors for invalid fields", () => {
  const errors = validateCheckoutForm({
    fullName: "",
    email: "not-an-email",
    phone: "bad!",
    address: "",
    city: "",
    postalCode: "1"
  });

  assert.equal(errors.fullName, "Please enter your full name.");
  assert.equal(errors.email, "Enter a valid email address.");
  assert.equal(errors.phone, "Enter a valid phone number.");
  assert.equal(errors.address, "Street address is required.");
  assert.equal(errors.city, "City is required.");
  assert.equal(errors.postalCode, "Enter a valid postal code.");
});

test("validateCheckoutForm passes valid payload", () => {
  const errors = validateCheckoutForm({
    fullName: "Jamie Green",
    email: "jamie@example.com",
    phone: "+1 555 123 1234",
    address: "123 Pet Lane",
    city: "Seattle",
    postalCode: "98101"
  });

  assert.deepEqual(errors, {});
});
