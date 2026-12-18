"""Shared-key access for the HTTPS lab mounted at /lab/."""
from datetime import timedelta
import os
import secrets

from flask import redirect, render_template, request, session


def protect_lab(app):
    """Keep direct local use available and require a key for hosted deployments."""
    host = os.getenv("LAB_PUBLIC_HOST")
    if not host:
        return
    key = os.environ.get("LAB_ACCESS_KEY", "")
    if len(key) < 16:
        raise RuntimeError("Set a random LAB_ACCESS_KEY of at least 16 characters.")
    app.config.update(
        TRUSTED_HOSTS=[host, "localhost", "127.0.0.1"],
        SECRET_KEY=secrets.token_bytes(32), SESSION_COOKIE_NAME="__Secure-roomfind-lab",
        SESSION_COOKIE_PATH="/lab", SESSION_COOKIE_SECURE=True,
        SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Strict",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=8), SESSION_REFRESH_EACH_REQUEST=False,
    )
    pages = {"/", "/agent", "/matrix", "/agent/custom"}

    @app.before_request
    def require_access():
        """Protect every resource including report downloads and paid API routes."""
        if request.path == "/health" and request.host.split(":")[0] in ("localhost", "127.0.0.1"):
            return
        if request.method == "POST" and request.path == "/unlock":
            return
        if session.get("access"):
            return
        if request.method == "GET" and request.path in pages:
            return render_template("unlock.html", target=request.path)
        return {"error": "Enter the lab access key to continue."}, 401

    @app.post("/unlock")
    def unlock():
        """Accept only the shared key and return to a known lab page."""
        target = request.form.get("target")
        if target not in pages or target == "/":
            target = "/agent"
        if not secrets.compare_digest(request.form.get("key", "").encode(), key.encode()):
            return render_template("unlock.html", target=target, invalid=True), 401
        session.clear()
        session.permanent = True
        session["access"] = True
        return redirect("/lab" + target, 303)

    @app.post("/lock")
    def lock():
        """End access on this browser without touching the Room Find account."""
        session.clear()
        return redirect("/lab/", 303)

    @app.after_request
    def protect_response(response):
        """Avoid leaving protected content in shared caches or embedded frames."""
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["X-Frame-Options"] = "DENY"
        return response
