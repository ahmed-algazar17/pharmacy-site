
var swiperHeader = new Swiper(".slide-swp", {
    pagination: {
        el: ".swiper-pagination",
        dynamicBullets: true,
        clickable: true
    },
    autoplay: {
        delay: 3000,
    }
    , loop: true,
});


/* sweeper slide product */

// سويبر الأدوية //

// BOTH home product sliders share the .slide_product class (drugs and
// cosmetics). Swiper's constructor with a selector only initializes the
// FIRST match, so initialize each element separately and keep every
// instance. `observer: true` makes Swiper watch for the slides that
// js/items_home.js injects after load and re-process them — without it
// the a11y module labelled the injected slides "NaN / 60".
window.productSwipers = [];
document.querySelectorAll(".slide_product").forEach(function (el) {
    window.productSwipers.push(new Swiper(el, {
        slidesPerView: 5,
        spaceBetween: 20,
        autoplay: {
            delay: 3000,
            disableOnInteraction: false
        },
        breakpoints: {
            0: {
                slidesPerView: 1.3,
            },
            576: {
                slidesPerView: 2,
            },
            768: {
                slidesPerView: 3,
            },
            992: {
                slidesPerView: 4,
            },
            1200: {
                slidesPerView: 5,
            },
        },
        navigation: {
            nextEl: el.querySelector(".swiper-button-next"),
            prevEl: el.querySelector(".swiper-button-prev")
        },
        loop: true,
        observer: true,
        observeParents: true,
    }));
});

// Backwards-compatible handle: the first product swiper.
window.swiperProducts = window.productSwipers[0] || null;

// Called by js/items_home.js after the product slides are injected, so
// Swiper re-measures and re-labels the new slides.
window.refreshProductSwipers = function () {
    window.productSwipers.forEach(function (swiper) {
        try { swiper.update(); } catch (e) { /* slider not ready yet */ }
    });
};
