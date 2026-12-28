package com.herocod.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/* ماسح رمز QR داخل التطبيق لربط الهاتف بالكمبيوتر مباشرة */
public class QrScanActivity extends Activity implements SurfaceHolder.Callback {
    public static final String EXTRA_RESULT = "qr_result";
    private static final int REQ_CAMERA = 9101;

    private SurfaceView preview;
    private SurfaceHolder holder;
    private Camera camera;
    private int cameraId = -1;
    private int orientation = 90;
    private int frameWidth = 640;
    private int frameHeight = 480;
    private boolean surfaceReady = false;
    private boolean finished = false;
    private long lastDecodeAt = 0;
    private MultiFormatReader reader;
    private final AtomicBoolean decoding = new AtomicBoolean(false);

    private float dp(float v) {
        return v * getResources().getDisplayMetrics().density;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        preview = new SurfaceView(this);
        root.addView(
                preview,
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        preview.getHolder().addCallback(this);

        TextView hint = new TextView(this);
        hint.setText("وجّه الكاميرا نحو رمز QR الظاهر في Hero Code على الكمبيوتر");
        hint.setTextColor(Color.WHITE);
        hint.setTextSize(16f);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding((int) dp(20), (int) dp(28), (int) dp(20), (int) dp(16));
        hint.setBackgroundColor(Color.parseColor("#99071412"));
        root.addView(
                hint,
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        Gravity.TOP));

        Button cancel = new Button(this);
        cancel.setText("إلغاء");
        cancel.setAllCaps(false);
        cancel.setTextColor(Color.WHITE);
        cancel.setBackgroundColor(Color.parseColor("#CC0d1f1b"));
        cancel.setTextSize(16f);
        FrameLayout.LayoutParams bp =
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        bp.bottomMargin = (int) dp(28);
        root.addView(cancel, bp);
        cancel.setOnClickListener(v -> finish());

        setContentView(root);

        reader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, EnumSet.of(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        reader.setHints(hints);
    }

    @Override
    protected void onResume() {
        super.onResume();
        tryOpenCamera();
    }

    @Override
    protected void onPause() {
        releaseCamera();
        super.onPause();
    }

    private void tryOpenCamera() {
        if (finished || camera != null || !surfaceReady || holder == null) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA);
            return;
        }
        openCamera(holder);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_CAMERA) return;
        if (grantResults != null
                && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            tryOpenCamera();
        } else {
            Toast.makeText(this, "يلزم السماح بالكاميرا لمسح رمز QR", Toast.LENGTH_LONG).show();
            finish();
        }
    }

    private void openCamera(SurfaceHolder surfaceHolder) {
        try {
            Camera.CameraInfo info = new Camera.CameraInfo();
            int count = Camera.getNumberOfCameras();
            cameraId = -1;
            for (int i = 0; i < count; i++) {
                Camera.getCameraInfo(i, info);
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) {
                    cameraId = i;
                    break;
                }
            }
            if (cameraId < 0 && count > 0) cameraId = 0;
            if (cameraId < 0) {
                Toast.makeText(this, "لا توجد كاميرا على هذا الجهاز", Toast.LENGTH_LONG).show();
                finish();
                return;
            }
            Camera.getCameraInfo(cameraId, info);
            orientation = info.orientation;
            camera = Camera.open(cameraId);
            camera.setDisplayOrientation(displayOrientation(info));

            Camera.Parameters p = camera.getParameters();
            List<Camera.Size> sizes = p.getSupportedPreviewSizes();
            Camera.Size best = null;
            if (sizes != null) {
                for (Camera.Size s : sizes) {
                    if (s.width <= 1280 && s.height <= 720) {
                        if (best == null || s.width * s.height > best.width * best.height) best = s;
                    }
                }
                if (best == null) best = sizes.get(0);
            }
            if (best != null) {
                p.setPreviewSize(best.width, best.height);
                frameWidth = best.width;
                frameHeight = best.height;
            }
            List<String> focusModes = p.getSupportedFocusModes();
            if (focusModes != null
                    && focusModes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
                p.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            }
            camera.setParameters(p);
            Camera.Size actual = camera.getParameters().getPreviewSize();
            if (actual != null) {
                frameWidth = actual.width;
                frameHeight = actual.height;
            }
            camera.setPreviewDisplay(surfaceHolder);
            final int w = frameWidth;
            final int h = frameHeight;
            camera.addCallbackBuffer(new byte[w * h * 3 / 2]);
            camera.setPreviewCallbackWithBuffer(
                    new Camera.PreviewCallback() {
                        @Override
                        public void onPreviewFrame(byte[] data, Camera cam) {
                            if (data != null && !finished && data.length >= w * h) {
                                handleFrame(data, w, h);
                            }
                            if (!finished && cam != null) {
                                try {
                                    cam.addCallbackBuffer(data);
                                } catch (Exception ignored) {
                                    /* تجاهل */
                                }
                            }
                        }
                    });
            camera.startPreview();
        } catch (Exception e) {
            releaseCamera();
            Toast.makeText(
                            this,
                            "تعذّر فتح الكاميرا — استخدم زر «تسجيل الدخول بحساب Google»",
                            Toast.LENGTH_LONG)
                    .show();
            finish();
        }
    }

    private int displayOrientation(Camera.CameraInfo info) {
        int result;
        if (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT) {
            result = (info.orientation + 90) % 360;
            result = (360 - result) % 360;
        } else {
            result = (info.orientation - 90 + 360) % 360;
        }
        return result;
    }

    private void handleFrame(byte[] data, int w, int h) {
        long now = System.currentTimeMillis();
        if (now - lastDecodeAt < 160) return;
        if (!decoding.compareAndSet(false, true)) return;
        lastDecodeAt = now;
        try {
            byte[] lum;
            int lw;
            int lh;
            int rot = ((orientation % 360) + 360) % 360;
            if (rot == 90) {
                lum = rotate90(data, w, h);
                lw = h;
                lh = w;
            } else if (rot == 270) {
                lum = rotate270(data, w, h);
                lw = h;
                lh = w;
            } else if (rot == 180) {
                lum = rotate180(data, w, h);
                lw = w;
                lh = h;
            } else {
                lum = new byte[w * h];
                System.arraycopy(data, 0, lum, 0, w * h);
                lw = w;
                lh = h;
            }
            PlanarYUVLuminanceSource source =
                    new PlanarYUVLuminanceSource(lum, lw, lh, 0, 0, lw, lh, false);
            BinaryBitmap bitmap = new BinaryBitmap(new HybridBinarizer(source));
            Result result = reader.decodeWithState(bitmap);
            if (result != null) {
                String text = result.getText();
                if (text != null && !text.trim().isEmpty()) {
                    final String out = text.trim();
                    runOnUiThread(() -> finishWithResult(out));
                }
            }
        } catch (Exception ignored) {
            /* لم يُعثر على رمز في هذه اللقطة */
        } finally {
            decoding.set(false);
        }
    }

    private static byte[] rotate90(byte[] y, int w, int h) {
        byte[] out = new byte[w * h];
        for (int row = 0; row < h; row++) {
            int src = row * w;
            for (int col = 0; col < w; col++) {
                int xp = h - 1 - row;
                int yp = col;
                out[yp * h + xp] = y[src + col];
            }
        }
        return out;
    }

    private static byte[] rotate270(byte[] y, int w, int h) {
        byte[] out = new byte[w * h];
        for (int row = 0; row < h; row++) {
            int src = row * w;
            for (int col = 0; col < w; col++) {
                int xp = row;
                int yp = w - 1 - col;
                out[yp * h + xp] = y[src + col];
            }
        }
        return out;
    }

    private static byte[] rotate180(byte[] y, int w, int h) {
        byte[] out = new byte[w * h];
        for (int row = 0; row < h; row++) {
            int src = row * w;
            int dst = (h - 1 - row) * w;
            for (int col = 0; col < w; col++) {
                out[dst + (w - 1 - col)] = y[src + col];
            }
        }
        return out;
    }

    private void finishWithResult(String text) {
        if (finished) return;
        finished = true;
        releaseCamera();
        Intent data = new Intent();
        data.putExtra(EXTRA_RESULT, text);
        setResult(RESULT_OK, data);
        finish();
    }

    private synchronized void releaseCamera() {
        Camera cam = camera;
        camera = null;
        if (cam != null) {
            try {
                cam.setPreviewCallbackWithBuffer(null);
            } catch (Exception ignored) {
                /* تجاهل */
            }
            try {
                cam.stopPreview();
            } catch (Exception ignored) {
                /* تجاهل */
            }
            try {
                cam.release();
            } catch (Exception ignored) {
                /* تجاهل */
            }
        }
    }

    @Override
    public void surfaceCreated(SurfaceHolder surfaceHolder) {
        holder = surfaceHolder;
        surfaceReady = true;
        tryOpenCamera();
    }

    @Override
    public void surfaceChanged(SurfaceHolder surfaceHolder, int format, int width, int height) {
        holder = surfaceHolder;
        surfaceReady = true;
        tryOpenCamera();
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder surfaceHolder) {
        surfaceReady = false;
        holder = null;
        releaseCamera();
    }
}
