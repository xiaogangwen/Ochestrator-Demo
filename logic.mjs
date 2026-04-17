export function filterProducts(products, criteria) {
  const query = (criteria.query || "").trim().toLowerCase();

  const filtered = products.filter((product) => {
    const inCategory = criteria.category === "all" || product.category === criteria.category;

    const inPriceBand =
      criteria.priceBand === "all" ||
      (criteria.priceBand === "under-20" && product.price < 20) ||
      (criteria.priceBand === "20-50" && product.price >= 20 && product.price <= 50) ||
      (criteria.priceBand === "over-50" && product.price > 50);

    const text = `${product.name} ${product.brand} ${product.tags.join(" ")}`.toLowerCase();
    const matchesQuery = !query || text.includes(query);

    return inCategory && inPriceBand && matchesQuery;
  });

  if (criteria.sortBy === "price-asc") {
    filtered.sort((a, b) => a.price - b.price);
  } else if (criteria.sortBy === "price-desc") {
    filtered.sort((a, b) => b.price - a.price);
  } else if (criteria.sortBy === "rating-desc") {
    filtered.sort((a, b) => b.rating - a.rating);
  } else {
    filtered.sort((a, b) => Number(b.featured) - Number(a.featured));
  }

  return filtered;
}

export function calculateTotals(products, cart, shippingMethod) {
  const entries = Object.entries(cart)
    .map(([productId, quantity]) => {
      const product = products.find((item) => item.id === productId);
      if (!product || quantity <= 0) {
        return null;
      }
      return { product, quantity };
    })
    .filter(Boolean);

  const subtotal = entries.reduce((sum, entry) => sum + entry.product.price * entry.quantity, 0);
  const baseShipping = subtotal === 0 ? 0 : subtotal >= 50 ? 0 : 6.99;
  const shipping = shippingMethod === "express" && subtotal > 0 ? baseShipping + 5 : baseShipping;

  return {
    itemCount: entries.reduce((sum, entry) => sum + entry.quantity, 0),
    subtotal,
    shipping,
    total: subtotal + shipping,
    entries
  };
}

export function validateCheckoutForm(formData) {
  const errors = {};

  if (!(formData.fullName || "").trim()) {
    errors.fullName = "Please enter your full name.";
  }

  if (!(formData.email || "").trim()) {
    errors.email = "Email is required.";
  } else if (!/^\S+@\S+\.\S+$/.test(formData.email.trim())) {
    errors.email = "Enter a valid email address.";
  }

  if ((formData.phone || "").trim() && !/^[0-9+()\-\s]{7,20}$/.test(formData.phone.trim())) {
    errors.phone = "Enter a valid phone number.";
  }

  if (!(formData.address || "").trim()) {
    errors.address = "Street address is required.";
  }

  if (!(formData.city || "").trim()) {
    errors.city = "City is required.";
  }

  if (!(formData.postalCode || "").trim()) {
    errors.postalCode = "Postal code is required.";
  } else if (!/^[A-Za-z0-9\-\s]{4,10}$/.test(formData.postalCode.trim())) {
    errors.postalCode = "Enter a valid postal code.";
  }

  return errors;
}
