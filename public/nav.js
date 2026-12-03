(async function () {
    let user = null;

    try {
        const response = await fetch("/me", {
            credentials: "same-origin"
        });

        if (response.ok) {
            const data = await response.json();
            user = data.user;
        }
    } catch (error) {
    }

    const requiredRoles = (document.body.dataset.role || "")
        .split(",")
        .filter(Boolean);

    if (requiredRoles.length > 0) {
        if (!user) {
            location.href =
                "/login.html?next=" +
                encodeURIComponent(location.pathname + location.search);
            return;
        }

        if (!requiredRoles.includes(user.role)) {
            document.querySelector("main").innerHTML = `
                <h1>No Permission</h1>
                <p>You do not have permission to view this page.</p>
                <p><a href="/">Back to Home</a></p>
            `;
        }
    }

    const links = [
        ["/", "Home"],
        ["/search.html", "Find Providers"]
    ];

    if (user && user.role === "Customer") {
        links.push(["/bookings.html", "My Bookings"]);
    }

    if (user && user.role === "Provider") {
        links.push(
            ["/dashboard.html", "Dashboard"],
            ["/skills.html", "My Services"],
            ["/requests.html", "Booking Requests"]
        );
    }

    if (user && user.role === "Admin") {
        links.push(["/admin.html", "Service Catalog"]);
    }

    if (!user) {
        links.push(
            ["/login.html", "Log In"],
            ["/register.html", "Create Account"]
        );
    }

    const header = document.createElement("header");

    let navLinks = "";

    for (const link of links) {
        navLinks += `
            <a href="${link[0]}">${esc(link[1])}</a>
        `;
    }

    header.innerHTML = `
        <div class="brand">
            <a href="/">HomeCare</a>
            <span>
            </span>
        </div>

        <nav>
            ${navLinks}

            ${
                user
                    ? `
                        <span class="who">
                            ${esc(user.name)} (${esc(user.role)})
                        </span>

                        <button class="link" id="logoutBtn">
                            Log Out
                        </button>
                    `
                    : ""
            }
        </nav>
    `;

    document.body.insertBefore(header, document.body.firstChild);

    const logoutButton = document.getElementById("logoutBtn");

    if (logoutButton) {
        logoutButton.addEventListener("click", async function () {
            await api("POST", "/logout", {});
            location.href = "/";
        });
    }

    const footer = document.createElement("footer");
    footer.textContent =
        "HomeCare · CSCI 4333 Class Project · Team Vital";

    document.body.appendChild(footer);

    document.dispatchEvent(
        new CustomEvent("homecare-ready", {
            detail: {
                user: user
            }
        })
    );
})();