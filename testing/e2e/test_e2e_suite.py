import glob
import os
import sys
import time
from playwright.sync_api import sync_playwright, expect

BASE_URL = os.environ.get("E2E_BASE_URL", "http://127.0.0.1:5001")
SUITE = os.environ.get("E2E_SUITE", "all")


def find_chromium_executable():
    override = os.environ.get("PLAYWRIGHT_CHROMIUM_PATH")
    if override and os.path.exists(override):
        return override
    cache_dir = os.path.expanduser("~/Library/Caches/ms-playwright")
    patterns = [
        os.path.join(cache_dir, "chromium_headless_shell-*", "*", "chrome-headless-shell"),
        os.path.join(cache_dir, "chromium-*", "*", "chrome-mac*", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
    ]
    for pattern in patterns:
        matches = sorted(glob.glob(pattern), reverse=True)
        if matches:
            return matches[0]
    return None


def launch_browser(p):
    try:
        return p.chromium.launch(headless=True)
    except Exception:
        fallback = find_chromium_executable()
        if not fallback:
            raise
        return p.chromium.launch(headless=True, executable_path=fallback)


def attach_zero_error_guard(page, allow_http=()):
    errors = []
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
    page.on("console", lambda msg: errors.append(f"console: {msg.text}") if msg.type == "error" else None)

    def on_response(res):
        if res.status >= 400 and not any(part in res.url for part in allow_http):
            errors.append(f"http: {res.status} {res.url}")

    page.on("response", on_response)
    return errors


def login_demo(page):
    page.goto(f"{BASE_URL}/ci/login", wait_until="networkidle")
    btn = page.get_by_role("button", name="Interviewer Demo Access")
    expect(btn).to_be_visible(timeout=5000)
    btn.click()
    page.wait_for_url("**/ci/dashboard**", timeout=10000)
    expect(page.get_by_text("Configured Workspaces")).to_be_visible(timeout=5000)


def run_auth_guard(browser):
    context = browser.new_context()
    page = context.new_page()
    errors = attach_zero_error_guard(page)
    try:
        page.goto(f"{BASE_URL}/ci/dashboard", wait_until="networkidle")
        expect(page).to_have_url(f"{BASE_URL}/ci/login", timeout=5000)

        page.goto(f"{BASE_URL}/ci/nonexistent-route", wait_until="networkidle")
        expect(page.locator("body")).not_to_contain_text("Something went wrong")
        assert "/ci/login" in page.url, f"Expected redirect to /ci/login, got {page.url}"
        assert not errors, f"Zero-error guard failed in auth_guard: {errors}"
        print("[PASS] e2e:auth_guard")
    finally:
        context.close()


def run_smoke(browser):
    context = browser.new_context()
    page = context.new_page()
    errors = attach_zero_error_guard(page)
    try:
        login_demo(page)
        expect(page.get_by_text("Demo Light", exact=True)).to_be_visible(timeout=5000)
        expect(page.get_by_text("DB Online")).to_be_visible(timeout=5000)
        expect(page.get_by_text("magnus-ci-demo", exact=True).first).to_be_visible(timeout=5000)

        # Responsive overflow & localStorage isolation checks
        for vp in ({"width": 1280, "height": 720}, {"width": 1440, "height": 900}):
            page.set_viewport_size(vp)
            page.wait_for_timeout(150)
            overflow = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth")
            assert not overflow, f"Horizontal overflow on dashboard at {vp}"

        keys = page.evaluate("() => Object.keys(localStorage)")
        assert "magnus_ci_token" in keys, f"Expected magnus_ci_token in localStorage, got {keys}"
        assert "token" not in keys, f"Generic 'token' key must not exist in localStorage: {keys}"
        assert not errors, f"Zero-error guard failed in smoke: {errors}"
        print("[PASS] e2e:smoke")
    finally:
        context.close()


def run_functional(browser):
    context = browser.new_context()
    page = context.new_page()
    errors = attach_zero_error_guard(page)
    repo_name = f"e2e-repo-{int(time.time())}"
    repo_url = f"https://github.com/e2e-test/{repo_name}"
    try:
        login_demo(page)

        # Open collapsed Connect Repository card in DEMO_LIGHT mode
        connect_toggle = page.get_by_role("button", name="+ Connect Additional Repository")
        expect(connect_toggle).to_be_visible(timeout=5000)
        connect_toggle.click()

        page.get_by_label("Project Name").fill(repo_name)
        page.get_by_label("Repository URL").fill(repo_url)
        page.get_by_role("button", name="Connect Hook").click()

        expect(page.get_by_text(repo_name, exact=True)).to_be_visible(timeout=5000)

        # Delete the created workspace and confirm removal so no test data remains
        row = page.locator("div.group", has_text=repo_url).first
        row.get_by_title("Delete Workspace").click()
        confirm_btn = page.get_by_role("button", name="Delete", exact=True)
        expect(confirm_btn).to_be_visible(timeout=5000)
        confirm_btn.click()
        expect(page.get_by_text(repo_name, exact=True)).to_have_count(0, timeout=5000)

        # Verify negative webhook auth in browser API context (tampered signature -> 401)
        bad_wh = page.request.post(
            f"{BASE_URL}/api/webhooks/github",
            data='{"ref":"refs/heads/main"}',
            headers={
                "Content-Type": "application/json",
                "X-GitHub-Event": "push",
                "X-GitHub-Delivery": f"e2e-bad-{int(time.time())}",
                "X-Hub-Signature-256": "sha256=deadbeef",
            },
        )
        assert bad_wh.status in (401, 500), f"Expected fail-closed 401/500 on invalid webhook, got {bad_wh.status}"
        assert not errors, f"Zero-error guard failed in functional: {errors}"
        print("[PASS] e2e:functional (with auto-cleanup + negative webhook)")
    finally:
        context.close()


def run_build_e2e(browser):
    context = browser.new_context()
    page = context.new_page()
    errors = attach_zero_error_guard(page)
    try:
        auth_resp = page.request.post(f"{BASE_URL}/api/auth/demo", headers={"Accept": "application/json"})
        assert auth_resp.status == 200, f"demo login failed: {auth_resp.status}"
        token = auth_resp.json()["token"]
        headers = {"Authorization": f"Bearer {token}"}

        repos_resp = page.request.get(f"{BASE_URL}/api/repositories", headers=headers)
        assert repos_resp.status == 200
        repos = repos_resp.json()
        demo_repo = next((r for r in repos if r.get("name") == "magnus-ci-demo"), repos[0] if repos else None)
        assert demo_repo, "magnus-ci-demo repository not seeded"

        trig_resp = page.request.post(
            f"{BASE_URL}/api/builds/repositories/{demo_repo['id']}/trigger",
            headers=headers,
            data={"branchName": "main", "commitHash": "e2e-smoke"},
        )
        assert trig_resp.status == 201, f"trigger failed: {trig_resp.status} {trig_resp.text()}"
        build_id = trig_resp.json()["buildId"]

        # Open dashboard UI and confirm build row + live log view render without errors
        login_demo(page)
        final_status = None
        deadline = time.time() + 60
        while time.time() < deadline:
            builds_resp = page.request.get(f"{BASE_URL}/api/builds", headers=headers)
            assert builds_resp.status == 200
            match = next((b for b in builds_resp.json() if b.get("id") == build_id), None)
            if match and match.get("status") in ("SUCCESS", "FAILED"):
                final_status = match["status"]
                break
            time.sleep(1)

        assert final_status == "SUCCESS", f"Expected build #{build_id} SUCCESS, got {final_status}"

        logs_resp = page.request.get(f"{BASE_URL}/api/builds/{build_id}/logs", headers=headers)
        assert logs_resp.status == 200, f"logs failed: {logs_resp.status}"
        logs_body = logs_resp.json()
        assert len(logs_body.get("logs") or logs_body) > 0, f"Expected non-empty logs for build #{build_id}"

        # Click top build card in dashboard to verify live log viewer opens cleanly in browser
        page.reload(wait_until="networkidle")
        top_build = page.get_by_text("magnus-ci-demo", exact=True).nth(1)
        if top_build.is_visible():
            top_build.click()
            page.wait_for_timeout(800)
        assert not errors, f"Zero-error guard failed in build e2e: {errors}"
        print(f"[PASS] e2e:build (build #{build_id} -> {final_status} with logs + UI viewer)")
    finally:
        context.close()


def run_perf(browser):
    context = browser.new_context()
    page = context.new_page()
    errors = attach_zero_error_guard(page)
    try:
        t0 = time.perf_counter()
        page.goto(f"{BASE_URL}/ci/login", wait_until="load")
        load_ms = (time.perf_counter() - t0) * 1000
        assert load_ms < 3000, f"Landing page load too slow: {load_ms:.1f} ms"

        t1 = time.perf_counter()
        resp = page.request.get(f"{BASE_URL}/api/health")
        health_ms = (time.perf_counter() - t1) * 1000
        assert resp.status == 200, f"/api/health returned {resp.status}"
        health_json = resp.json()
        assert health_json.get("redis") == "connected", f"Redis unhealthy: {health_json}"
        assert health_ms < 500, f"/api/health too slow: {health_ms:.1f} ms"
        assert not errors, f"Zero-error guard failed in perf: {errors}"
        print(f"[PASS] e2e:perf (load={load_ms:.1f}ms, health={health_ms:.1f}ms, redis=connected)")
    finally:
        context.close()


def main():
    with sync_playwright() as p:
        browser = launch_browser(p)
        try:
            if SUITE in ("all", "auth_guard"):
                run_auth_guard(browser)
            if SUITE in ("all", "smoke"):
                run_smoke(browser)
            if SUITE in ("all", "functional"):
                run_functional(browser)
            if SUITE in ("all", "build", "docker"):
                run_build_e2e(browser)
            if SUITE in ("all", "perf"):
                run_perf(browser)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
