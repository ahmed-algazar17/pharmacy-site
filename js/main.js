let category_list = document.querySelector(".category_list");

function open_category_list() {
       category_list.classList.toggle("active")

}



var cart = document.querySelector('.cart');
function open_close_cart() {
       cart.classList.toggle("active")
}
loadProducts()
       .then(data => {
              const addToCartButtons = document.querySelectorAll(".btn_add_cart")

              addToCartButtons.forEach(button => {
                     // Skip buttons already bound by category.js / product.js
                     if (button.dataset.bound) return
                     button.dataset.bound = "1"
                     button.addEventListener("click", (event) => {
                            const productId = event.target.getAttribute('data-id')
                            const selecetedproduct = data.find(product => product.id == productId)

                            if (!selecetedproduct) return

                            // Honor the card's unit picker (علبة / شريط)
                            // when the card has one.
                            const card = event.target.closest('.product')
                            const pick = readUnitPicker(card)
                            if (!addToCart(selecetedproduct, pick.unit, pick.quantity)) return

                            const allMatchingButtons = document.querySelectorAll(`.btn_add_cart[data-id="${productId}"]`)

                            allMatchingButtons.forEach(btn => {
                                   btn.classList.add("active")
                                   btn.innerHTML = `<i class="fa-solid fa-cart-shopping"></i> Item In Cart`

                            })
                     })
              })
       })

// Add a product to the cart in the chosen unit ('box' علبة by default,
// or 'strip' شريط for strip-sold products) and quantity. Lines are
// merged per product + unit and capped at the unit's availability
// (whole boxes = floor(stock); strips = floor(stock × strips_per_box)).
// Returns true when something was actually added.
function addToCart(product, unit, quantity) {

       if (!product) return false

       unit = unit === 'strip' && hasStrips(product) ? 'strip' : 'box'
       quantity = Math.max(1, parseInt(quantity, 10) || 1)

       const available = availableForUnit(product, unit)
       if (available <= 0) return false

       let cart = JSON.parse(localStorage.getItem('cart')) || []
       const existing = cart.find(item => item.id === product.id && (item.unit || 'box') === unit)
       const inCart = existing ? existing.quantity : 0
       const toAdd = Math.min(quantity, available - inCart)
       if (toAdd <= 0) return false

       if (existing) {
              existing.quantity += toAdd
       } else {
              cart.push({ ...product, unit: unit, unit_price: unitPrice(product, unit), quantity: toAdd })
       }
       localStorage.setItem('cart', JSON.stringify(cart))
       updateCart()
       return true
}
function updateCart() {
       const cartItemContainer = document.getElementById("cart_items")

       const cart = JSON.parse(localStorage.getItem('cart')) || []

       var total_price = 0
       var total_count = 0

       cartItemContainer.innerHTML = "";

       cart.forEach((item, index) => {              
              const unit_price_item = item.unit_price != null ? Number(item.unit_price) : Number(item.price_egp) || 0;
              let total_price_item = unit_price_item * item.quantity;
              total_price += total_price_item
              total_count += item.quantity
              
              cartItemContainer.innerHTML += `

              <div class="item_cart">
                <img src="${assetURL(item.image)}" alt="">
                <div class="content">
                    <h4>${item.trade_name}${item.unit === 'strip' ? ' <span class="unit-tag">شريط</span>' : ''}</h4>
                    <p class="price_cart">EG${total_price_item}</p>
                    <div class="quantity_control">
                        <button class="decrease_quantity" data-index="${index}">-</button>
                        <span class="quantity">${item.quantity}</span>
                        <button class="increase_quantity" data-index="${index}">+</button>

                    </div>
                </div>

                <button class="delete_item" data-index="${index}"> <i class="fa-solid fa-trash-can"></i></button>

            </div>
       
       `
       })

       const price_cart_total = document.querySelector(".price_cart_total")

       const count_item_cart = document.querySelector(".Count_item_cart")
       
       const count_item_header = document.querySelector(".count-item-header")

price_cart_total.innerHTML=` EG ${total_price}`
count_item_cart.innerHTML = total_count
count_item_header.innerHTML= total_count


       const increaseButtons = document.querySelectorAll(".increase_quantity")
       const decreaseButtons = document.querySelectorAll(".decrease_quantity")

       increaseButtons.forEach(button => {
              button.addEventListener("click", (event) => {
                     const itemIndex = event.target.getAttribute("data-index")
                     increaseQuantity(itemIndex)
              })
       })
       decreaseButtons.forEach(button => {
              button.addEventListener("click", (event) => {
                     const itemIndex = event.target.getAttribute("data-index")
                     decreaseQuantity(itemIndex)
              })
       })



       const delteButtons = document.querySelectorAll('.delete_item')
       delteButtons.forEach(button => {
              button.addEventListener('click', (event) => {
                     const itemIndex = event.target.closest('button').getAttribute('data-index')
                     removeFromCart(itemIndex)
              })
       })

}
function increaseQuantity(index){
       let cart = JSON.parse(localStorage.getItem('cart')) || []
       const item = cart[index]
       if (!item) return
       // Never beyond the chosen unit's availability.
       if (item.quantity >= availableForUnit(item, item.unit || 'box')) return
       item.quantity += 1
       localStorage.setItem('cart' , JSON.stringify(cart))
       updateCart()
}
function decreaseQuantity(index) {
    let cart = JSON.parse(localStorage.getItem('cart')) || []
    if (cart[index].quantity > 1) {
        cart[index].quantity -= 1
        localStorage.setItem('cart', JSON.stringify(cart))
        updateCart()
    }
}
function removeFromCart(index) {
       const cart = JSON.parse(localStorage.getItem('cart')) || []

       const removeProduct = cart.splice(index, 1)[0]
       localStorage.setItem('cart', JSON.stringify(cart))
       updateCart()
       updateButoonsState(removeProduct.id)
}
function updateButoonsState(productId) {
       const allMatchingButtons = document.querySelectorAll(`.btn_add_cart[data-id="${productId}"]`)
       allMatchingButtons.forEach(button => {
              button.classList.remove('active');
              button.innerHTML = `<i class="fa-solid fa-cart-shopping"></i> add to cart`

       })

}
updateCart()

var favorite = document.querySelector('.favorite');
function open_close_favorite() {
       favorite.classList.toggle("active")
}
loadProducts()
       .then(data => {
              const addToFavoriteButtons = document.querySelectorAll('.icon_product')
              addToFavoriteButtons.forEach(button => {
                     if (button.dataset.bound) return
                     button.dataset.bound = "1"
                     button.addEventListener("click" , (event) => {
                            const productId = event.target.getAttribute('data-id')
                            const selecetedproduct = data.find(product => product.id == productId)

                            addToFavorite(selecetedproduct)

                            const allMatchingButtons = document.querySelectorAll(`.icon_product[data-id="${productId}"]`)
                            allMatchingButtons.forEach(btn => {
                                   btn.classList.add("active")
                                   btn.innerHTML = `<i class="fa-solid fa-heart"></i> `
                            })
                     })
              })

       })

function addToFavorite(product){
       let favorite = JSON.parse(localStorage.getItem('favorite')) || []
       if (favorite.some(item => item.id === product.id)) return
       favorite.push({ ...product })
       localStorage.setItem('favorite' , JSON.stringify(favorite))
       updatefavorite()
}
function updatefavorite() {
    const favoriteItemContainer = document.getElementById("favorite_items");
    const favorite = JSON.parse(localStorage.getItem('favorite')) || [];
    favoriteItemContainer.innerHTML = "";

    favorite.forEach((item, index) => {
        favoriteItemContainer.innerHTML += `
        <div class="item_favorite">
            <img src="${assetURL(item.image)}" alt="">
            <div class="content">
                <h4>${item.trade_name}</h4>
                <p class="price_favorite">EG${window.effectivePrice ? effectivePrice(item) : item.price_egp}</p>
            </div>
            <button class="delete_item" data-index="${index}">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        </div>`;
    });

    const count_item_favorite = document.querySelector(".Count_item_favorite");
    const count_header_favorite = document.querySelector(".count-header-favorite");

    const total_count = favorite.length;
    if (count_item_favorite) count_item_favorite.innerHTML = total_count;
    if (count_header_favorite) count_header_favorite.innerHTML = total_count;

    const deleteButtons = document.querySelectorAll('.delete_item');
    deleteButtons.forEach(button => {
        button.addEventListener('click', (event) => {
            const itemIndex = event.target.closest('button').getAttribute('data-index');
            removeFromFavorite(itemIndex);
        });
    });
}
function removeFromFavorite(index) {
       const favorite = JSON.parse(localStorage.getItem('favorite')) || []

       const removeProduct = favorite.splice(index, 1)[0]
       localStorage.setItem('favorite', JSON.stringify(favorite))
       updatefavorite()
       updateButtonsState(removeProduct.id)
}
function updateButtonsState(productId) {
       const allMatchingButtons = document.querySelectorAll(`.icon_product[data-id="${productId}"]`)
       allMatchingButtons.forEach(button => {
              button.classList.remove('active');
              button.innerHTML = `<i class="fa-regular fa-heart"></i>`;
       });
}
updatefavorite();

/* start search*/

// Home-page search: sends the visitor to the matching category page with
// the query pre-filled in that page's filter box.
(function () {
       const searchInput = document.getElementById("searchInput")
       const searchBtn = document.getElementById("searchBtn")
       if (!searchInput || !searchBtn) return

       function goToCategory(category, query) {
              const page = pageURL(category === "cosmetics" ? "cosmetics.html" : "drugs.html")
              window.location.href = page + (query ? "?search=" + encodeURIComponent(query) : "")
       }

       // Matches English name, Arabic name or company (query already lowercased).
       function productMatches(product, q) {
              return (product.trade_name || "").toLowerCase().includes(q) ||
                     (product.trade_name_ar || "").toLowerCase().includes(q) ||
                     (product.company || "").toLowerCase().includes(q)
       }

       function runSearch() {
              const query = searchInput.value.trim()
              const select = document.getElementById("category")
              const chosen = select ? select.value : "All category"

              if (chosen === "DRUGS") return goToCategory("drugs", query)
              if (chosen === "COSMETICS") return goToCategory("cosmetics", query)
              if (!query) return goToCategory("drugs", "")

              const q = query.toLowerCase()

              // "All category": find which category the first match lives in.
              // Try the API search first; on ANY failure (API down, a static
              // server answering with an error page, file:// fetch block) fall
              // back to the local catalog via loadProducts(), which never
              // rejects - so the search always ends in a navigation or an
              // alert, never in silent nothing.
              fetch(window.API_BASE + "/api/products?search=" + encodeURIComponent(query))
                     .then(response => {
                            if (!response.ok) throw new Error("search failed")
                            return response.json()
                     })
                     .then(data => {
                            if (!Array.isArray(data)) throw new Error("search failed")
                            return data
                     })
                     .catch(() => loadProducts().then(data => data.filter(product => productMatches(product, q))))
                     .then(results => {
                            if (!results || !results.length) {
                                   alert("No products found for \"" + query + "\"")
                                   return
                            }
                            goToCategory(results[0].category, query)
                     })
                     .catch(() => alert("No products found for \"" + query + "\""))
       }

       searchBtn.addEventListener("click", runSearch)
       searchInput.addEventListener("keydown", (event) => {
              if (event.key === "Enter") runSearch()
       })
})()

/* end search */

/*start log in */

// ===================================================
// 1. دوال القائمة المنسدلة للملف الشخصي
// ===================================================

// دالة فتح/إغلاق القائمة المنسدلة
function toggleProfileDropdown(event) {
    event.preventDefault();
    event.stopPropagation(); // منع إغلاق القائمة فوراً
    const menu = document.getElementById('profileDropdownMenu');
    if (menu) {
        menu.classList.toggle('show');
    }
}

// دالة إغلاق القائمة عند النقر خارجها
document.addEventListener('click', function(e) {
    const menu = document.getElementById('profileDropdownMenu');
    const toggle = document.querySelector('.profile-toggle');
    
    // تأكد من وجود العناصر قبل المعالجة
    if (menu && toggle) {
        // إذا كان النقر ليس داخل القائمة وليس على زر التبديل، أغلق القائمة
        if (!menu.contains(e.target) && !toggle.contains(e.target)) {
            menu.classList.remove('show');
        }
    }
});


// ===================================================
// 2. دالة التحقق من الدخول وتحديث الـ Header
// ===================================================

function checkLoginStatus() {
    const authButtons = document.getElementById("authButtons");
    const isLoggedIn = localStorage.getItem("isLoggedIn") === "true";
    const user = JSON.parse(localStorage.getItem("user"));
    
    // التحقق من وجود الحاوية (مهم في كل الصفحات)
    if (!authButtons) return;

    if (isLoggedIn && user) {
        // 🚀 التعديل: عرض أيقونة الملف الشخصي مع قائمة منسدلة
        const userName = user.username.split(' ')[0];
        
        authButtons.innerHTML = `
            <div class="profile-dropdown-container">
                <a href="#" class="header-links-button profile-toggle" onclick="toggleProfileDropdown(event)">
                    <span class="user-name-header">Welcome, ${userName}!</span>
                    <i class="fa-solid fa-user-circle fa-xl"></i>
                </a>
                
                <div class="profile-dropdown-menu" id="profileDropdownMenu">
                    <a href="${pageURL('account.html')}#profile"><i class="fa-solid fa-address-card"></i> My Profile</a>
                    <a href="${pageURL('account.html')}#orders"><i class="fa-solid fa-box-open"></i> My Orders</a>
                    <a href="#" onclick="handleLogout(event)"><i class="fa-solid fa-right-from-bracket"></i> Log Out</a>
                </div>
            </div>
        `;
    } else {
        // المستخدم غير مسجل دخوله: عرض أزرار الدخول والتسجيل
        authButtons.innerHTML = `
            <a href="${pageURL('login.html')}" class="header-links-button">
                Log in <i class="fa-solid fa-right-to-bracket"></i>
            </a>
            <a href="${pageURL('signup.html')}" class="header-links-button">
                Sign up <i class="fa-solid fa-user-plus"></i>
            </a>
        `;
    }
}

// ===================================================
// 3. دالة تسجيل الخروج (handleLogout)
// ===================================================

function handleLogout(event) {
    event.preventDefault();
    
    // 1. إزالة علامة تسجيل الدخول والتوكن
    if (window.clearSession) { clearSession(); } else { localStorage.removeItem("isLoggedIn"); localStorage.removeItem("token"); localStorage.removeItem("user"); }
    
    // 2. توجيه المستخدم لصفحة الـ Index (الرئيسية)
    // هذا سيؤدي إلى إعادة تحميل الصفحة تلقائيًا وتحديث الـ Header
    window.location.href = homeURL();
    
    // (إزالة alert() للحصول على تجربة مستخدم أنظف)
    // alert("You have been logged out successfully.");
}


// ===================================================
// 4. التنفيذ عند تحميل الصفحة
// ===================================================
document.addEventListener("DOMContentLoaded", checkLoginStatus);

// ملاحظة: تأكد من إضافة ستايلات profile-dropdown-container و profile-dropdown-menu إلى ملف style.css ليعمل التصميم بشكل صحيح.

/*end log in */