// ===================================================
// Category pages (drugs.html / cosmetics.html)
// Renders a full product grid for the category named in
// <body data-category="drugs|cosmetics">, using the same
// product-card markup as the home page (js/items_home.js).
// ===================================================

// Product card markup — identical to the home-page cards, minus the
// swiper-slide wrapper, with image/name linking to the product page.
window.productCardHTML = function (product, cart, favorite) {
    const isInCart = cart.some(cartItem => cartItem.id === product.id)
    const isInFavorite = favorite.some(favItem => favItem.id === product.id)

    return `
        <div class="product">
            <div class="img_product">
                <a href="product.html?id=${product.id}"><img loading="lazy" src="${assetURL(product.image)}" alt=""></a>
            </div>
            ${starsHTML(product.rating_avg, product.rating_count)}
            <p class="name_product"><a href="product.html?id=${product.id}">${product.trade_name}</a></p>

            <div class="price">
                <p><span>${product.price_egp}</span></p>
                <p class="old_price">${product.dosage_form}</p>
            </div>

            ${stockBadgeHTML(product)}

            ${unitPickerHTML(product, 'c')}

            <div class="icon">
                <span class="btn_add_cart ${isInCart ? 'active' : ''} ${isInStock(product) ? '' : 'disabled'}" data-id="${product.id}">
                    <i class="fa-solid fa-cart-shopping"></i>${isInCart ? 'Item In Cart' : 'add to cart'}
                </span>
                <span class="icon_product ${isInFavorite ? 'active' : ''}" data-id="${product.id}">
                    <i class="fa-regular fa-heart"></i>
                </span>
            </div>
        </div>
    `
}

// Bind add-to-cart / favorite buttons inside a container, the same way
// js/main.js does. Buttons already bound (by main.js or a previous
// render) carry data-bound and are skipped.
window.bindCardButtons = function (container, data) {
    container.querySelectorAll(".btn_add_cart").forEach(button => {
        if (button.dataset.bound) return
        button.dataset.bound = "1"
        button.addEventListener("click", (event) => {
            const productId = event.target.getAttribute('data-id')
            const selectedProduct = data.find(product => product.id == productId)
            if (!selectedProduct) return
            if (!isInStock(selectedProduct)) return // out of stock: button is disabled

            // Honor the card's unit picker (علبة / شريط) when present.
            const pick = readUnitPicker(button.closest('.product'))
            if (!addToCart(selectedProduct, pick.unit, pick.quantity)) return

            document.querySelectorAll(`.btn_add_cart[data-id="${productId}"]`).forEach(btn => {
                btn.classList.add("active")
                btn.innerHTML = `<i class="fa-solid fa-cart-shopping"></i> Item In Cart`
            })
        })
    })

    container.querySelectorAll(".icon_product").forEach(button => {
        if (button.dataset.bound) return
        button.dataset.bound = "1"
        button.addEventListener("click", (event) => {
            const productId = event.target.getAttribute('data-id')
            const selectedProduct = data.find(product => product.id == productId)
            if (!selectedProduct) return

            addToFavorite(selectedProduct)

            document.querySelectorAll(`.icon_product[data-id="${productId}"]`).forEach(btn => {
                btn.classList.add("active")
                btn.innerHTML = `<i class="fa-solid fa-heart"></i> `
            })
        })
    })
}

;(function () {
    const category = document.body.getAttribute('data-category')
    const grid = document.getElementById("category_grid")
    if (!category || !grid) return

    const countEl = document.getElementById("category_count")
    const emptyEl = document.getElementById("category_empty")
    const searchInput = document.getElementById("categorySearch")

    let allProducts = []

    function render(products) {
        const cart = JSON.parse(localStorage.getItem('cart')) || []
        const favorite = JSON.parse(localStorage.getItem('favorite')) || []

        grid.innerHTML = products.map(product => productCardHTML(product, cart, favorite)).join("")
        window.bindCardButtons(grid, allProducts)

        if (countEl) countEl.textContent = products.length
        if (emptyEl) emptyEl.style.display = products.length ? "none" : "block"
    }

    function applySearch() {
        const query = (searchInput ? searchInput.value : "").trim().toLowerCase()
        if (!query) {
            render(allProducts)
            return
        }
        render(allProducts.filter(product =>
            (product.trade_name || "").toLowerCase().includes(query) ||
            (product.trade_name_ar || "").toLowerCase().includes(query) ||
            (product.company || "").toLowerCase().includes(query)))
    }

    loadProducts()
        .then(data => {
            allProducts = data.filter(product => product.category === category)

            // Arriving from the home-page search: ?search=<query>
            const initialQuery = new URLSearchParams(window.location.search).get("search")
            if (initialQuery && searchInput) searchInput.value = initialQuery

            applySearch()
        })

    if (searchInput) {
        searchInput.addEventListener("input", applySearch)
    }
})()
