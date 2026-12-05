// ===================================================
// Product detail page (product.html?id=<id>)
// Loads one product from the API (falling back to the
// static items_home.json via loadProducts) and renders it
// with working add-to-cart / favorite buttons, plus the
// product's customer reviews (average, list, rating form).
// ===================================================
(function () {
    const container = document.getElementById("product_detail")
    if (!container) return

    const reviewsContainer = document.getElementById("product_reviews")
    const id = new URLSearchParams(window.location.search).get("id")

    // Review names/comments are customer-supplied: always escape them.
    function escapeHTML(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]))
    }

    // No product selected (the header PRODUCT button, an old
    // bookmark, or an id that matches nothing): show a simple
    // category chooser — two big buttons, DRUGS and COSMETICS —
    // instead of a dead-end message.
    function showCategoryChooser() {
        document.title = "Products | DR / ESRAA ELALFY PHARMACY"
        container.innerHTML = `
            <div class="category-chooser">
                <h2 class="chooser-title">PRODUCTS</h2>
                <p class="chooser-subtitle">Choose a category</p>
                <div class="chooser-buttons">
                    <a class="btn chooser-btn" href="drugs.html"><i class="fa-solid fa-pills"></i> DRUGS</a>
                    <a class="btn chooser-btn" href="cosmetics.html"><i class="fa-solid fa-wand-magic-sparkles"></i> COSMETICS</a>
                </div>
            </div>
        `
    }

    if (!id) {
        showCategoryChooser()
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
            showCategoryChooser()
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
                    <div id="detail_stars">${starsHTML(product.rating_avg, product.rating_count)}</div>
                    <p class="detail-meta"><strong>Company:</strong> ${product.company || '-'}</p>
                    <p class="detail-meta"><strong>Dosage form:</strong> ${product.dosage_form || '-'}</p>
                    <p class="detail-meta"><strong>Category:</strong> ${product.category || '-'}</p>
                    <div class="price">
                        <p><span>${product.price_egp} EGP</span></p>
                    </div>
                    ${hasStrips(product) ? `<p class="detail-meta"><strong>بالشريط:</strong> العلبة فيها ${product.strips_per_box} شرايط — الشريط بـ ${stripPrice(product)} EGP</p>` : ''}
                    <p class="detail-stock">${stockBadgeHTML(product)}</p>
                    ${unitPickerHTML(product, 'd')}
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

        loadReviews()
    })

    // ---------------------------------------------------------------
    // Reviews: average + list + (for logged-in customers) a form.
    // Reviews live only in the backend API — when the site runs
    // without it (static fallback), the section simply stays empty.
    // ---------------------------------------------------------------
    let selectedRating = 0

    function currentUser() {
        try { return JSON.parse(localStorage.getItem('user')) || null } catch { return null }
    }

    function pickerHTML(value) {
        let html = ''
        for (let i = 1; i <= 5; i++) {
            html += `<i class="${i <= value ? 'fa-solid' : 'fa-regular'} fa-star" data-value="${i}"></i>`
        }
        return html
    }

    function bindPicker() {
        const picker = document.getElementById('rate_stars')
        if (!picker) return
        picker.querySelectorAll('i').forEach(icon => {
            icon.addEventListener('click', () => {
                selectedRating = Number(icon.getAttribute('data-value'))
                picker.innerHTML = pickerHTML(selectedRating)
                bindPicker()
            })
        })
    }

    function renderReviews(data) {
        if (!reviewsContainer) return
        const average = data.average
        const count = data.count || 0
        const reviews = data.reviews || []
        const user = currentUser()
        const canReview = !!(window.getAuthToken() && getAuthToken() && user && user.role === 'customer')

        let html = '<h3 class="reviews-title">Customer Reviews</h3>'
        if (count > 0) {
            html += `<div class="reviews-summary">${starsHTML(average, count)}<span class="reviews-average">${Number(average).toFixed(1)} out of 5</span></div>`
        } else {
            html += '<p class="reviews-empty">No reviews yet — be the first to rate this product.</p>'
        }

        html += '<div class="reviews-list">' + reviews.map(review => `
            <div class="review-item">
                <div class="review-head">
                    <strong class="review-author">${escapeHTML(review.author_name)}</strong>
                    ${starsHTML(review.rating)}
                    <span class="review-date">${escapeHTML(String(review.created_at || '').slice(0, 10))}</span>
                </div>
                ${review.comment ? `<p class="review-comment">${escapeHTML(review.comment)}</p>` : ''}
            </div>`).join('') + '</div>'

        if (canReview) {
            const mine = reviews.find(review => review.user_id === user.id)
            if (mine && !selectedRating) selectedRating = mine.rating
            html += `
            <form class="review-form" id="review_form">
                <h4>${mine ? 'Update your review' : 'Write a review'}</h4>
                <div class="rate-stars" id="rate_stars">${pickerHTML(selectedRating)}</div>
                <label>Your name
                    <input type="text" id="review_name" value="${escapeHTML(user.name || user.username || '')}">
                </label>
                <label>Your review
                    <textarea id="review_comment" rows="3" placeholder="What did you think of this product?">${mine ? escapeHTML(mine.comment || '') : ''}</textarea>
                </label>
                <p class="review-error" id="review_error"></p>
                <button type="submit" class="btn review-submit">Submit review</button>
            </form>`
        } else {
            html += '<p class="reviews-login-note">Please <a href="login.html">log in</a> with a customer account to rate this product.</p>'
        }

        reviewsContainer.innerHTML = html
        bindPicker()
        const form = document.getElementById('review_form')
        if (form) form.addEventListener('submit', submitReview)
    }

    function loadReviews() {
        if (!reviewsContainer) return
        fetch(window.API_BASE + '/api/products/' + encodeURIComponent(id) + '/reviews')
            .then(response => {
                if (!response.ok) throw new Error('Reviews API error')
                return response.json()
            })
            .then(renderReviews)
            .catch(() => { reviewsContainer.innerHTML = '' })
    }

    function submitReview(event) {
        event.preventDefault()
        const errorEl = document.getElementById('review_error')
        if (!selectedRating) {
            errorEl.textContent = 'Please choose a star rating first.'
            return
        }
        const payload = {
            rating: selectedRating,
            name: document.getElementById('review_name').value,
            comment: document.getElementById('review_comment').value
        }
        fetch(window.API_BASE + '/api/products/' + encodeURIComponent(id) + '/reviews', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify(payload)
        })
            .then(response => response.json()
                .catch(() => ({}))
                .then(data => {
                    if (!response.ok) throw new Error(data.error || 'Could not save your review')
                    return data
                }))
            .then(data => {
                // Refresh the header stars in place, then the whole section.
                const headerStars = document.getElementById('detail_stars')
                if (headerStars) headerStars.innerHTML = starsHTML(data.average, data.count)
                loadReviews()
            })
            .catch(err => { errorEl.textContent = err.message })
    }
})()
