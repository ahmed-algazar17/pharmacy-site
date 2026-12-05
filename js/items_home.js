loadProducts()
    .then(data => {

        const cart = JSON.parse(localStorage.getItem('cart')) || []

        const favorite = JSON.parse(localStorage.getItem('favorite')) || []

        const swiper_items_sale = document.getElementById("swiper_items_sale")

        const swiper_cosmotics = document.getElementById("swiper_cosmotics")

        // Pages without the home swipers (about, faq, ...) have nothing to render.
        if (!swiper_items_sale && !swiper_cosmotics) return

        // The home sliders are a showcase: rendering the whole catalog
        // (3,306 products) froze the page, so each slider shows a capped
        // selection — in-stock products first. The full catalog lives on
        // the category pages and in search.
        const HOME_SLIDER_LIMIT = 60

        function showcase(products) {
            const inStock = products.filter(p => isInStock(p))
            const rest = products.filter(p => !isInStock(p))
            return inStock.concat(rest).slice(0, HOME_SLIDER_LIMIT)
        }

        function cardHTML(product) {
            const isInCart = cart.some(cartItem => cartItem.id === product.id)
            return `
                    <div class="swiper-slide product">
                        <!-- <span class="sale_present">50%</span> -->
                        <div class="img_product">
                            <a href="${pageURL('product.html')}?id=${product.id}"><img loading="lazy" src="${assetURL(product.image)}" alt=""></a>
                        </div>
                        ${starsHTML(product.rating_avg, product.rating_count)}
                        <p class="name_product"><a href="${pageURL('product.html')}?id=${product.id}">${product.trade_name}</a></p>

                        <div class="price">
                            ${priceHTML(product)}
                            <p class="old_price">${product.dosage_form}</p>
                        </div>

                        ${stockBadgeHTML(product)}

                        ${unitPickerHTML(product, 'h')}

                        <div class="icon">
                            <span class="btn_add_cart ${isInCart ? 'active' : ''} ${isInStock(product) ? '' : 'disabled'}" data-id="${product.id}">
                                <i class="fa-solid fa-cart-shopping"></i>${isInCart ? 'Item In Cart' : 'add to cart'}
                            </span>
                            <span class="icon_product ${favorite.some(favItem => favItem.id === product.id) ? 'active' : ''}" data-id="${product.id}">
                                <i class="fa-regular fa-heart"></i>
                            </span>
                        </div>

                    </div>
                `
        }

        // Build each slider's HTML in one string and assign it once —
        // the old per-product `innerHTML +=` re-parsed the whole slider
        // on every product and locked the tab with a big catalog.
        if (swiper_items_sale) {
            const drugs = data.filter(product => product.category == "drugs")
            swiper_items_sale.innerHTML = showcase(drugs).map(cardHTML).join("")
        }

        if (swiper_cosmotics) {
            const cosmetics = data.filter(product => product.category == "cosmetics")
            swiper_cosmotics.innerHTML = showcase(cosmetics).map(cardHTML).join("")
        }

        // The product swipers were initialized (js/swiper.js) while their
        // wrappers were still empty; now that the slides exist, refresh
        // them so Swiper re-processes the injected slides. Without this,
        // Swiper's a11y module labelled the unprocessed slides
        // "NaN / 60" (seen on the live site near the product cards).
        if (window.refreshProductSwipers) {
            requestAnimationFrame(() => window.refreshProductSwipers())
        }

  })
