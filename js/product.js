// ===================================================
// Product detail page (product.html?id=<id>)
// Loads one product from the API (falling back to the
// static items_home.json via loadProducts) and renders it
// with working add-to-cart / favorite buttons.
// ===================================================
(function () {
    const container = document.getElementById("product_detail")
    if (!container) return

    const id = new URLSearchParams(window.location.search).get("id")

    function showMessage(text) {
        container.innerHTML = `
            <div class="detail-message">
                <p>${text}</p>
                <p>
                    <a href="drugs.html">Browse Drugs</a> |
                    <a href="cosmetics.html">Browse Cosmetics</a>
                </p>
            </div>`
    }

    if (!id) {
        showMessage("No product selected.")
        return
    }

    function fetchProduct() {
        return fetch(window.API_BASE + '/api/products/' + encodeURIComponent(id))
            .then(response => {
                if (!response.ok) throw new Error('Product API error')
                return response.json()
            })
            .catch(() => loadProducts().then(data =>
                data.find(product => product.id == id) || null))
    }

    fetchProduct().then(product => {
        if (!product) {
            showMessage("Product not found.")
            return
        }

        document.title = product.trade_name + " | DR / ESRAA ELALFY PHARMACY"

        const cart = JSON.parse(localStorage.getItem('cart')) || []
        const favorite = JSON.parse(localStorage.getItem('favorite')) || []
        const isInCart = cart.some(cartItem => cartItem.id === product.id)
        const isInFavorite = favorite.some(favItem => favItem.id === product.id)
        const backPage = product.category === "cosmetics" ? "cosmetics.html" : "drugs.html"
        const backLabel = product.category === "cosmetics" ? "Cosmetics" : "Drugs"

        container.innerHTML = `
            <div class="product detail-card">
                <div class="detail-img">
                    <img src="${assetURL(product.image)}" alt="${product.trade_name}">
                </div>
                <div class="detail-info">
                    <h2 class="detail-name">${product.trade_name}</h2>
                    <div class="stars">
                        <i class="fa-solid fa-star"></i>
                        <i class="fa-solid fa-star"></i>
                        <i class="fa-solid fa-star"></i>
                        <i class="fa-solid fa-star"></i>
                        <i class="fa-solid fa-star"></i>
                    </div>
                    <p class="detail-meta"><strong>Company:</strong> ${product.company || '-'}</p>
                    <p class="detail-meta"><strong>Dosage form:</strong> ${product.dosage_form || '-'}</p>
                    <p class="detail-meta"><strong>Category:</strong> ${product.category || '-'}</p>
                    <div class="price">
                        <p><span>${product.price_egp} EGP</span></p>
                    </div>
                    <p class="detail-stock">${stockBadgeHTML(product)}</p>
                    <div class="icon">
                        <span class="btn_add_cart ${isInCart ? 'active' : ''} ${isInStock(product) ? '' : 'disabled'}" data-id="${product.id}">
                            <i class="fa-solid fa-cart-shopping"></i>${isInCart ? 'Item In Cart' : 'add to cart'}
                        </span>
                        <span class="icon_product ${isInFavorite ? 'active' : ''}" data-id="${product.id}">
                            <i class="fa-regular fa-heart"></i>
                        </span>
                    </div>
                    <p class="detail-back"><a href="${backPage}">&larr; Back to ${backLabel}</a></p>
                </div>
            </div>
        `

        // Reuse the shared card-button binding (js/category.js).
        if (window.bindCardButtons) window.bindCardButtons(container, [product])
    })
})()
