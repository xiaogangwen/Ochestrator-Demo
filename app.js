import { calculateTotals, filterProducts, validateCheckoutForm } from "./logic.mjs";

const products = [
  {
    id: "dog-food-001",
    name: "Salmon Adult Dog Food",
    category: "dogs",
    brand: "Paws & Co",
    price: 29.99,
    rating: 4.7,
    tags: ["meal", "protein", "grain-free"],
    inStock: true,
    featured: true
  },
  {
    id: "dog-toy-001",
    name: "Rope Tug Toy Set",
    category: "dogs",
    brand: "Wagline",
    price: 14.5,
    rating: 4.4,
    tags: ["toy", "durable"],
    inStock: true,
    featured: false
  },
  {
    id: "cat-litter-001",
    name: "Natural Clumping Litter",
    category: "cats",
    brand: "Whisker Home",
    price: 21.0,
    rating: 4.6,
    tags: ["litter", "odor-control"],
    inStock: true,
    featured: true
  },
  {
    id: "cat-tree-001",
    name: "Cozy Cat Tower",
    category: "cats",
    brand: "Purr Nest",
    price: 64.0,
    rating: 4.8,
    tags: ["furniture", "play"],
    inStock: true,
    featured: false
  },
  {
    id: "bird-feed-001",
    name: "Seed & Fruit Bird Blend",
    category: "birds",
    brand: "SkyPerch",
    price: 12.25,
    rating: 4.3,
    tags: ["feed", "vitamin"],
    inStock: true,
    featured: false
  },
  {
    id: "fish-filter-001",
    name: "Quiet Tank Filter",
    category: "fish",
    brand: "BlueCurrent",
    price: 52.4,
    rating: 4.5,
    tags: ["tank", "cleaning"],
    inStock: true,
    featured: true
  },
  {
    id: "hamster-home-001",
    name: "Hamster Habitat Kit",
    category: "small-pets",
    brand: "Nibble House",
    price: 38.5,
    rating: 4.2,
    tags: ["habitat", "starter"],
    inStock: true,
    featured: false
  },
  {
    id: "pet-shampoo-001",
    name: "Soothing Oatmeal Shampoo",
    category: "care",
    brand: "Gentle Fur",
    price: 18.75,
    rating: 4.7,
    tags: ["grooming", "care"],
    inStock: true,
    featured: true
  }
];

const categories = ["all", ...new Set(products.map((product) => product.category))];

const state = {
  query: "",
  category: "all",
  priceBand: "all",
  sortBy: "recommended",
  shippingMethod: "standard",
  cart: {},
  orderPlaced: false
};

let lastFocusedElement = null;

const elements = {
  categoryChips: document.getElementById("category-chips"),
  categoryFilter: document.getElementById("category-filter"),
  priceFilter: document.getElementById("price-filter"),
  sortBy: document.getElementById("sort-by"),
  search: document.getElementById("search"),
  resultCount: document.getElementById("result-count"),
  productGrid: document.getElementById("product-grid"),
  openCart: document.getElementById("open-cart"),
  closeCart: document.getElementById("close-cart"),
  cartPanel: document.getElementById("cart-panel"),
  backdrop: document.getElementById("backdrop"),
  cartItems: document.getElementById("cart-items"),
  subtotal: document.getElementById("subtotal"),
  shipping: document.getElementById("shipping"),
  grandTotal: document.getElementById("grand-total"),
  cartCount: document.getElementById("cart-count"),
  checkoutForm: document.getElementById("checkout-form"),
  checkoutStatus: document.getElementById("checkout-status"),
  shippingMethod: document.getElementById("shipping-method"),
  summaryLines: document.getElementById("summary-lines"),
  summaryTotals: document.getElementById("summary-totals")
};

function formatCurrency(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD"
  }).format(value);
}

function getFilteredProducts() {
  return filterProducts(products, {
    query: state.query,
    category: state.category,
    priceBand: state.priceBand,
    sortBy: state.sortBy
  });
}

function getTotals() {
  return calculateTotals(products, state.cart, state.shippingMethod);
}

function renderCategoryControls() {
  elements.categoryChips.innerHTML = "";
  elements.categoryFilter.innerHTML = "";

  categories.forEach((category) => {
    const label = category === "all" ? "All" : category.replace("-", " ");

    const chip = document.createElement("button");
    chip.className = "chip";
    chip.type = "button";
    chip.textContent = label;
    chip.dataset.category = category;
    if (category === state.category) {
      chip.classList.add("active");
    }

    const option = document.createElement("option");
    option.value = category;
    option.textContent = label;

    elements.categoryChips.appendChild(chip);
    elements.categoryFilter.appendChild(option);
  });

  elements.categoryFilter.value = state.category;
}

function renderProducts() {
  const filtered = getFilteredProducts();
  elements.resultCount.textContent = `${filtered.length} product${filtered.length === 1 ? "" : "s"}`;

  if (filtered.length === 0) {
    elements.productGrid.innerHTML = "<div class='empty-card'>No products found. Try adjusting your filters.</div>";
    return;
  }

  elements.productGrid.innerHTML = filtered
    .map(
      (product) => `
      <article class="product-card">
        <div class="product-meta">
          <span>${product.brand}</span>
          <span>${product.rating.toFixed(1)} / 5</span>
        </div>
        <h3>${product.name}</h3>
        <p class="product-meta">Category: ${product.category.replace("-", " ")}</p>
        <div class="price-line">
          <strong>${formatCurrency(product.price)}</strong>
          <span class="stock">${product.inStock ? "In stock" : "Out of stock"}</span>
        </div>
        <button class="add-btn" type="button" data-add-id="${product.id}" ${
          product.inStock ? "" : "disabled"
        }>
          Add to cart
        </button>
      </article>
    `
    )
    .join("");
}

function renderCart() {
  const totals = getTotals();

  elements.cartCount.textContent = String(totals.itemCount);
  elements.subtotal.textContent = formatCurrency(totals.subtotal);
  elements.shipping.textContent = formatCurrency(totals.shipping);
  elements.grandTotal.textContent = formatCurrency(totals.total);

  if (totals.entries.length === 0) {
    elements.cartItems.innerHTML = "<div class='empty-card'>Your cart is empty. Add some treats and essentials.</div>";
  } else {
    elements.cartItems.innerHTML = totals.entries
      .map(
        (entry) => `
          <div class="cart-item">
            <h4>${entry.product.name}</h4>
            <p>${formatCurrency(entry.product.price)} each</p>
            <div class="cart-tools">
              <div class="qty-wrap">
                <button class="qty-btn" type="button" data-qty-action="decrease" data-id="${entry.product.id}" aria-label="Decrease quantity">-</button>
                <span>${entry.quantity}</span>
                <button class="qty-btn" type="button" data-qty-action="increase" data-id="${entry.product.id}" aria-label="Increase quantity">+</button>
              </div>
              <button class="remove-btn" type="button" data-remove-id="${entry.product.id}">Remove</button>
            </div>
          </div>
        `
      )
      .join("");
  }

  renderSummary(totals);
}

function renderSummary(totals = getTotals()) {
  if (totals.entries.length === 0) {
    elements.summaryLines.innerHTML = "<p class='checkout-copy'>No items selected yet.</p>";
  } else {
    elements.summaryLines.innerHTML = totals.entries
      .map(
        (entry) => `
        <div class="summary-line">
          <span>${entry.product.name} x${entry.quantity}</span>
          <strong>${formatCurrency(entry.quantity * entry.product.price)}</strong>
        </div>
      `
      )
      .join("");
  }

  elements.summaryTotals.innerHTML = `
    <div class="summary-line"><span>Subtotal</span><strong>${formatCurrency(totals.subtotal)}</strong></div>
    <div class="summary-line"><span>Shipping</span><strong>${formatCurrency(totals.shipping)}</strong></div>
    <div class="summary-line"><span>Total</span><strong>${formatCurrency(totals.total)}</strong></div>
  `;
}

function setCartPanelOpen(isOpen) {
  elements.cartPanel.classList.toggle("open", isOpen);
  elements.cartPanel.setAttribute("aria-hidden", String(!isOpen));
  elements.backdrop.hidden = !isOpen;

  if (isOpen) {
    lastFocusedElement = document.activeElement;
    const firstFocusable = getFocusableElements(elements.cartPanel)[0];
    if (firstFocusable) {
      firstFocusable.focus();
    }
  } else if (lastFocusedElement instanceof HTMLElement) {
    lastFocusedElement.focus();
  }
}

function getFocusableElements(container) {
  return Array.from(
    container.querySelectorAll(
      "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"
    )
  ).filter((node) => !node.hasAttribute("disabled") && !node.getAttribute("aria-hidden"));
}

function handleDocumentKeydown(event) {
  const isCartOpen = elements.cartPanel.classList.contains("open");
  if (!isCartOpen) {
    return;
  }

  if (event.key === "Escape") {
    event.preventDefault();
    setCartPanelOpen(false);
    return;
  }

  if (event.key !== "Tab") {
    return;
  }

  const focusable = getFocusableElements(elements.cartPanel);
  if (focusable.length === 0) {
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;

  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function addToCart(productId) {
  state.cart[productId] = (state.cart[productId] || 0) + 1;
  renderCart();
}

function updateQuantity(productId, nextQuantity) {
  if (nextQuantity <= 0) {
    delete state.cart[productId];
  } else {
    state.cart[productId] = nextQuantity;
  }
  renderCart();
}

function clearFieldErrors() {
  const errorNodes = document.querySelectorAll("[data-error-for]");
  errorNodes.forEach((node) => {
    node.textContent = "";
  });

  const inputs = elements.checkoutForm.querySelectorAll("input, select");
  inputs.forEach((input) => {
    input.removeAttribute("aria-invalid");
  });
}

function showFieldErrors(errors) {
  Object.entries(errors).forEach(([fieldName, message]) => {
    const errorNode = document.querySelector(`[data-error-for='${fieldName}']`);
    const inputNode = elements.checkoutForm.elements[fieldName];

    if (errorNode) {
      errorNode.textContent = message;
    }
    if (inputNode) {
      inputNode.setAttribute("aria-invalid", "true");
    }
  });
}

function bindEvents() {
  document.addEventListener("keydown", handleDocumentKeydown);

  elements.search.addEventListener("input", (event) => {
    state.query = event.target.value;
    renderProducts();
  });

  elements.categoryFilter.addEventListener("change", (event) => {
    state.category = event.target.value;
    renderCategoryControls();
    renderProducts();
  });

  elements.priceFilter.addEventListener("change", (event) => {
    state.priceBand = event.target.value;
    renderProducts();
  });

  elements.sortBy.addEventListener("change", (event) => {
    state.sortBy = event.target.value;
    renderProducts();
  });

  elements.categoryChips.addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) {
      return;
    }
    state.category = chip.dataset.category;
    elements.categoryFilter.value = state.category;
    renderCategoryControls();
    renderProducts();
  });

  elements.productGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-add-id]");
    if (!button) {
      return;
    }
    addToCart(button.dataset.addId);
    setCartPanelOpen(true);
  });

  elements.cartItems.addEventListener("click", (event) => {
    const removeButton = event.target.closest("[data-remove-id]");
    if (removeButton) {
      updateQuantity(removeButton.dataset.removeId, 0);
      return;
    }

    const qtyButton = event.target.closest("[data-qty-action]");
    if (!qtyButton) {
      return;
    }

    const productId = qtyButton.dataset.id;
    const current = state.cart[productId] || 0;
    const delta = qtyButton.dataset.qtyAction === "increase" ? 1 : -1;
    updateQuantity(productId, current + delta);
  });

  elements.openCart.addEventListener("click", () => setCartPanelOpen(true));
  elements.closeCart.addEventListener("click", () => setCartPanelOpen(false));
  elements.backdrop.addEventListener("click", () => setCartPanelOpen(false));

  elements.shippingMethod.addEventListener("change", (event) => {
    state.shippingMethod = event.target.value;
    renderCart();
  });

  elements.checkoutForm.addEventListener("submit", (event) => {
    event.preventDefault();

    clearFieldErrors();

    const totals = getTotals();
    if (totals.itemCount === 0) {
      elements.checkoutStatus.textContent = "Your cart is empty. Add items before checkout.";
      return;
    }

    const formData = Object.fromEntries(new FormData(elements.checkoutForm).entries());
    const errors = validateCheckoutForm(formData);

    if (Object.keys(errors).length > 0) {
      showFieldErrors(errors);
      elements.checkoutStatus.textContent = "Please fix the highlighted fields.";

      const firstField = Object.keys(errors)[0];
      const node = elements.checkoutForm.elements[firstField];
      if (node) {
        node.focus();
      }
      return;
    }

    state.orderPlaced = true;
    state.cart = {};
    elements.checkoutForm.reset();
    state.shippingMethod = "standard";
    elements.shippingMethod.value = "standard";
    elements.checkoutStatus.textContent = "Order placed successfully. A confirmation email is on the way.";

    renderCart();
    setCartPanelOpen(false);
  });
}

function init() {
  renderCategoryControls();
  bindEvents();
  renderProducts();
  renderCart();
}

init();
