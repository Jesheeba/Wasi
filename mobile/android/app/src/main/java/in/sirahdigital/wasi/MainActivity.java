package in.sirahdigital.wasi;

import android.graphics.Color;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Edge-to-edge on every Android version, not only 15+ where it is forced.
        // Transparent bars with light icons; the app's dark window background
        // shows through. Capacitor's SystemBars plugin pads the web view clear
        // of the bars. Replaces @capacitor/status-bar, whose setStatusBarColor
        // is deprecated in Android 15 (Play Console warning, 2026-12-07).
        EdgeToEdge.enable(
            this,
            SystemBarStyle.dark(Color.TRANSPARENT),
            SystemBarStyle.dark(Color.TRANSPARENT)
        );
        super.onCreate(savedInstanceState);
    }
}
