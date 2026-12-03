loadProducts()
    .then(data => {

        const cart = JSON.parse(localStorage.getItem('cart')) || []

        const favorite = JSON.parse(localStorage.getItem('favorite')) || []

        const swiper_items_sale = document.getElementById("swiper_items_sale")

        const swiper_cosmotics = document.getElementById("swiper_cosmotics")

        // Pages without the home swipers (about, faq, ...) have nothing to render.
        if (!swiper_items_sale && !swiper_cosmotics) return

        data.forEach(product => {
            if (product.category == "drugs") {

                const isInCart = cart.some(cartItem => cartItem.id === product.id)

                swiper_items_sale.innerHTML +=

                    `
                
                    <div class="swiper-slide product">
                        <!-- <span class="sale_present">50%</span> -->
                        <div class="img_product">
                            <a href="${pageURL('product.html')}?id=${product.id}"><img src="${assetURL(product.image)}" alt=""></a>
                        </div>
                        <div class="stars">
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                        </div>
                        <p class="name_product"><a href="${pageURL('product.html')}?id=${product.id}">${product.trade_name}</a></p>

                        <div class="price">
                            <p><span>${product.price_egp}</span></p>
                            <p class="old_price">${product.dosage_form}</p>
                        </div>

                        ${stockBadgeHTML(product)}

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
            };
        });

        data.forEach(product => {

            if (product.category == "cosmetics") {
                const isInCart = cart.some(cartItem => cartItem.id === product.id)


                swiper_cosmotics.innerHTML +=
                    `
                    <div class="swiper-slide product">
                        <!-- <span class="sale_present">50%</span> -->
                        <div class="img_product">
                            <a href="${pageURL('product.html')}?id=${product.id}"><img src="${assetURL(product.image)}" alt=""></a>
                        </div>
                        <div class="stars">
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                            <i class="fa-solid fa-star"></i>
                        </div>
                        <p class="name_product"><a href="${pageURL('product.html')}?id=${product.id}">${product.trade_name}</a></p>

                        <div class="price">
                            <p><span>${product.price_egp}</span></p>
                            <p class="old_price">${product.dosage_form}</p>
                        </div>

                        ${stockBadgeHTML(product)}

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
        });

  })
