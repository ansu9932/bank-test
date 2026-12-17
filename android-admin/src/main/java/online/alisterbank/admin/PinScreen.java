package online.alisterbank.admin;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.view.Gravity;
import android.widget.*;
import java.util.Arrays;
import java.util.function.Consumer;

final class PinScreen extends ScrollView {
    private final TextView title, hint;
    private final TextView[] dots = new TextView[4];
    private final char[] digits = new char[4];
    private int count;
    private boolean busy;
    private final Consumer<char[]> submit;
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private TextView text(String value, int size, int color) {
        TextView view = new TextView(getContext());
        view.setGravity(Gravity.CENTER);
        view.setText(value);
        view.setTextColor(color);
        view.setTextSize(size);
        return view;
    }
    private GradientDrawable bubble(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(radius));
        shape.setColor(color);
        return shape;
    }

    PinScreen(Context context, boolean setup, Consumer<char[]> submit) {
        super(context);
        this.submit = submit;
        setFillViewport(true);
        setBackgroundColor(0xff101116);
        LinearLayout body = new LinearLayout(context);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setGravity(Gravity.CENTER);
        body.setPadding(dp(12), dp(24), dp(12), dp(24));
        addView(body, new LayoutParams(-1, -2));
        ImageView mark = new ImageView(context);
        mark.setImageResource(R.drawable.alister);
        mark.setBackground(bubble(0xff101116, 19));
        mark.setClipToOutline(true);
        mark.setContentDescription("Alister Admin");
        body.addView(mark, dp(84), dp(84));
        title = text(setup ? "Set your PIN" : "Enter your PIN", 25, 0xfffafafd);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        title.setPadding(0,dp(24),0,dp(10));
        body.addView(title);
        LinearLayout row = new LinearLayout(context);
        row.setGravity(Gravity.CENTER);
        for (int i = 0; i < 4; ++i) {
            dots[i] = text("", 12, 0xffffffff);
            LinearLayout.LayoutParams cell = new LinearLayout.LayoutParams(dp(13), dp(13));
            cell.setMargins(dp(9),dp(12),dp(9),dp(8));
            row.addView(dots[i], cell);
        }
        body.addView(row);
        hint = text(setup ? "Use this PIN to unlock this phone." : "", 14, 0xffc9cbd5);
        hint.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
        hint.setMinHeight(dp(48));
        body.addView(hint);
        for (String line : new String[]{"123","456","789"," 0⌫"}) {
            LinearLayout keys = new LinearLayout(context);
            keys.setGravity(Gravity.CENTER);
            body.addView(keys);
            for (char digit : line.toCharArray()) {
                TextView key = text(String.valueOf(digit), 26, 0xfffafafd);
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(75),dp(64));
                params.setMargins(dp(9),dp(6),dp(9),dp(6));
                keys.addView(key, params);
                if (digit == ' ') continue;
                key.setBackground(new RippleDrawable(ColorStateList.valueOf(0x44ffffff),
                    bubble(digit == '⌫' ? 0xff101116 : 0xff22242e, 22), null));
                key.setFilterTouchesWhenObscured(true);
                key.setFocusable(true);
                if (digit == '⌫') key.setContentDescription("Delete digit");
                key.setOnClickListener(v -> tap(digit));
            }
        }
        update();
    }

    private void update() {
        for (int i = 0; i < dots.length; i++)
            dots[i].setBackground(bubble(i < count ? 0xffff556e : 0xff555866, 9));
    }
    private void tap(char digit) {
        if (busy) return;
        hint.setText("");
        if (digit != '⌫') digits[count++] = digit;
        else if (count > 0) digits[--count] = 0;
        update();
        if (count == 4) {
            busy = true;
            char[] code = digits.clone();
            Arrays.fill(digits, (char)0);
            submit.accept(code);
        }
    }
    void reset(String prompt, String message) {
        busy = false;
        count = 0;
        Arrays.fill(digits, (char)0);
        title.setText(prompt);
        hint.setText(message);
        update();
    }
}
