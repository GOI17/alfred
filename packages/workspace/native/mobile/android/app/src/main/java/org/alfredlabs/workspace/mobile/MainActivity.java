package org.alfredlabs.workspace.mobile;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.stream.Collectors;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int CAMERA_PERMISSION_REQUEST = 9041;
    private WebView remote;
    private Uri workspaceOrigin;
    private PermissionRequest pendingCamera;
    private boolean cameraPromptOpen;

    @Override
    protected void load() {
        try (BufferedReader input = new BufferedReader(new InputStreamReader(getAssets().open("capacitor.config.json"), StandardCharsets.UTF_8))) {
            JSONObject config = new JSONObject(input.lines().collect(Collectors.joining("\n")));
            String workspace = config.optString("workspaceOrigin");
            if (!workspace.isEmpty()) {
                loadRemote(Uri.parse(workspace), Uri.parse(config.optString("workspaceAccessOrigin")));
                return;
            }
        } catch (IOException | JSONException e) {
            throw new IllegalStateException("Could not load Workspace configuration.", e);
        }
        super.load();
    }

    private static boolean sameOrigin(Uri url, Uri origin) {
        return "https".equals(url.getScheme()) && "https".equals(origin.getScheme()) && url.getHost() != null
            && url.getUserInfo() == null && url.getHost().equalsIgnoreCase(origin.getHost()) && port(url) == port(origin);
    }

    private static int port(Uri url) { return url.getPort() == -1 ? 443 : url.getPort(); }

    private void loadRemote(Uri workspace, Uri access) {
        // Do not initialize the Capacitor bridge for remote content.
        FrameLayout screen = new FrameLayout(this);
        workspaceOrigin = workspace;
        remote = new WebView(this);
        WebSettings settings = remote.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER);
        settings.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(remote, false);
        screen.addView(remote, new FrameLayout.LayoutParams(-1, -1));

        Button retry = new Button(this);
        retry.setText("No se pudo conectar a Workspace. Reintentar");
        FrameLayout.LayoutParams centered = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER);
        screen.addView(retry, centered);
        ViewCompat.setOnApplyWindowInsetsListener(screen, (view, insets) -> {
            var padding = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(screen);

        Runnable connect = () -> {
            retry.setVisibility(View.GONE);
            remote.setVisibility(View.VISIBLE);
            remote.loadUrl(workspace.toString());
        };
        Runnable unavailable = () -> {
            finishCameraRequest(false);
            remote.setVisibility(View.INVISIBLE);
            retry.setVisibility(View.VISIBLE);
        };
        retry.setOnClickListener(view -> connect.run());
        remote.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                String[] resources = request.getResources();
                // The Access login can navigate, but only Workspace may request video, never audio.
                if (cameraPromptOpen || !isWorkspacePage() || !sameOrigin(request.getOrigin(), workspace)
                    || resources.length != 1 || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0])) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    return;
                }
                pendingCamera = request;
                cameraPromptOpen = true;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST);
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingCamera == request) pendingCamera = null;
            }
        });
        remote.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView web, String url, Bitmap favicon) {
                finishCameraRequest(false);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                Uri target = request.getUrl();
                return !sameOrigin(target, workspace) && !sameOrigin(target, access);
            }

            @Override
            public void onReceivedError(WebView web, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) unavailable.run();
            }

            @Override
            public void onReceivedHttpError(WebView web, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 500) unavailable.run();
            }

            @Override
            public void onReceivedSslError(WebView web, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (error.getUrl().equals(web.getUrl())) unavailable.run();
            }
        });
        if (sameOrigin(workspace, workspace)) connect.run();
        else {
            retry.setEnabled(false);
            unavailable.run();
        }
    }

    private boolean isWorkspacePage() {
        String url = remote == null ? null : remote.getUrl();
        return url != null && remote.getVisibility() == View.VISIBLE && sameOrigin(Uri.parse(url), workspaceOrigin);
    }

    private void finishCameraRequest(boolean granted) {
        PermissionRequest request = pendingCamera;
        pendingCamera = null;
        if (request == null) return;
        if (granted && isWorkspacePage()) request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else request.deny();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        // BridgeActivity discards permission results without a bridge (the connected variant).
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERMISSION_REQUEST && cameraPromptOpen) {
            cameraPromptOpen = false;
            finishCameraRequest(grantResults.length == 1 && grantResults[0] == PackageManager.PERMISSION_GRANTED);
        }
    }

    @Override
    protected void onPause() {
        if (remote != null) CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        finishCameraRequest(false);
        if (remote != null) {
            ((FrameLayout) remote.getParent()).removeView(remote);
            remote.destroy();
        }
        super.onDestroy();
    }
}
