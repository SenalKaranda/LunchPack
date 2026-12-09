package io.github.senalkaranda.lunchpack;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.Map;

/**
 * "Today's lunch" home-screen widget.
 * It only displays what the app already worked out (saved by LunchWidgetPlugin); it never fetches anything.
 */
public class TodayLunchWidget extends AppWidgetProvider {

    static final String ACTION_OPEN_TODAY = "io.github.senalkaranda.lunchpack.OPEN_TODAY";
    private static final String ACTION_REFRESH = "io.github.senalkaranda.lunchpack.WIDGET_REFRESH";
    private static final String PREFS = "lunchpack_widget";
    private static final String KEY_SNAPSHOT = "snapshot";

    /**
     * Layout and text sizes for each widget size (width x height in dp, smallest first).
     * Android 12+ switches between them itself as the widget is resized; older Android uses fitting().
     * The sizes were checked by rendering every state (see README, "Home-screen widget").
     */
    enum Size {
        SMALL(R.layout.widget_today_small, 100, 80, 11, 30, 16, 13, 12, false, false), // about 2x2 on a phone
        WIDE(R.layout.widget_today, 200, 80, 11, 30, 17, 13, 12, true, false), // short and wide: no extra line
        ROOMY(R.layout.widget_today, 240, 115, 11, 38, 19, 14, 12, true, true),
        LARGE(R.layout.widget_today, 300, 150, 14, 56, 26, 18, 16, true, true); // tablets

        final int layout;
        final float minWidthDp;
        final float minHeightDp;
        final float whenSp;
        final float emojiSp;
        final float titleSp;
        final float detailSp;
        final float extraSp;
        final boolean showDate;
        final boolean showExtra;

        Size(
            int layout,
            float minWidthDp,
            float minHeightDp,
            float whenSp,
            float emojiSp,
            float titleSp,
            float detailSp,
            float extraSp,
            boolean showDate,
            boolean showExtra
        ) {
            this.layout = layout;
            this.minWidthDp = minWidthDp;
            this.minHeightDp = minHeightDp;
            this.whenSp = whenSp;
            this.emojiSp = emojiSp;
            this.titleSp = titleSp;
            this.detailSp = detailSp;
            this.extraSp = extraSp;
            this.showDate = showDate;
            this.showExtra = showExtra;
        }

        /** Largest size that fits; SMALL if none does. */
        static Size fitting(int widthDp, int heightDp) {
            if (widthDp <= 0) return ROOMY; // launcher didn't say
            int h = heightDp > 0 ? heightDp : 110;
            Size best = SMALL;
            for (Size s : values()) {
                if (widthDp >= s.minWidthDp && h >= s.minHeightDp) best = s;
            }
            return best;
        }
    }

    /** Colours per kind of day, matching the app (teal school, orange pack, yellow choose, purple no school). */
    private enum Look {
        SCHOOL(R.drawable.widget_bg_school, R.color.lp_school_dark),
        PACK(R.drawable.widget_bg_pack, R.color.lp_pack_dark),
        DECIDE(R.drawable.widget_bg_decide, R.color.lp_decide_dark),
        NO_SCHOOL(R.drawable.widget_bg_noschool, R.color.lp_purple_dark),
        NEUTRAL(R.drawable.widget_bg_neutral, R.color.lp_ink);

        final int background;
        final int titleColor;

        Look(int background, int titleColor) {
            this.background = background;
            this.titleColor = titleColor;
        }

        static Look of(String kind) {
            switch (kind) {
                case "school":
                    return SCHOOL;
                case "pack":
                    return PACK;
                case "decide":
                    return DECIDE;
                case "noschool":
                    return NO_SCHOOL;
                default:
                    return NEUTRAL;
            }
        }
    }

    /** Called by LunchWidgetPlugin with the app's latest snapshot (JSON from www/js/widget.js). */
    static void saveSnapshot(Context context, String json) {
        prefs(context).edit().putString(KEY_SNAPSHOT, json).apply();
    }

    /** Redraw every LunchPack widget on the home screen. Returns how many there are. */
    static int updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, TodayLunchWidget.class));
        render(context, manager, ids);
        return ids.length;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_REFRESH.equals(intent.getAction())) {
            updateAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        render(context, manager, ids);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle newOptions) {
        render(context, manager, new int[] { id });
    }

    @Override
    public void onDisabled(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(refreshIntent(context));
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void render(Context context, AppWidgetManager manager, int[] ids) {
        if (ids == null || ids.length == 0) return;
        LunchWidgetData data = LunchWidgetData.parse(prefs(context).getString(KEY_SNAPSHOT, null));
        LocalDateTime now = LocalDateTime.now();
        LocalDate today = now.toLocalDate();
        LocalDate target = LunchWidgetData.targetDate(now);
        LunchWidgetData.Day day = data.dayFor(target);
        for (int id : ids) {
            manager.updateAppWidget(id, viewsFor(context, manager, id, day, target, today));
        }
        scheduleNextChange(context, now);
    }

    private static RemoteViews viewsFor(Context context, AppWidgetManager manager, int id, LunchWidgetData.Day day, LocalDate target, LocalDate today) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Map<SizeF, RemoteViews> bySize = new HashMap<>();
            for (Size s : Size.values()) {
                bySize.put(new SizeF(s.minWidthDp, s.minHeightDp), build(context, s, day, target, today));
            }
            return new RemoteViews(bySize);
        }
        Bundle options = manager.getAppWidgetOptions(id);
        int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        return build(context, Size.fitting(width, height), day, target, today);
    }

    private static RemoteViews build(Context context, Size size, LunchWidgetData.Day day, LocalDate target, LocalDate today) {
        RemoteViews v = new RemoteViews(context.getPackageName(), size.layout);
        Look look = Look.of(day.kind);
        String when = LunchWidgetData.whenText(target, today, size.showDate);
        boolean showExtra = size.showExtra && !day.extra.isEmpty();

        v.setInt(android.R.id.background, "setBackgroundResource", look.background);
        v.setTextViewText(R.id.widget_when, when);
        v.setTextViewText(R.id.widget_emoji, day.emoji);
        v.setTextViewText(R.id.widget_title, day.title);
        v.setTextColor(R.id.widget_title, context.getColor(look.titleColor));
        v.setTextViewText(R.id.widget_detail, day.detail);
        v.setTextViewText(R.id.widget_extra, day.extra);
        v.setViewVisibility(R.id.widget_extra, showExtra ? View.VISIBLE : View.GONE);

        v.setTextViewTextSize(R.id.widget_when, TypedValue.COMPLEX_UNIT_SP, size.whenSp);
        v.setTextViewTextSize(R.id.widget_emoji, TypedValue.COMPLEX_UNIT_SP, size.emojiSp);
        v.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, size.titleSp);
        v.setTextViewTextSize(R.id.widget_detail, TypedValue.COMPLEX_UNIT_SP, size.detailSp);
        v.setTextViewTextSize(R.id.widget_extra, TypedValue.COMPLEX_UNIT_SP, size.extraSp);

        String spoken = when + ": " + day.title + ". " + day.detail + (showExtra ? ". " + day.extra : "");
        v.setContentDescription(android.R.id.background, spoken);
        v.setOnClickPendingIntent(android.R.id.background, openAppIntent(context));
        return v;
    }

    /** Tapping the widget opens the app on Today. A custom action makes a running app get onNewIntent. */
    private static PendingIntent openAppIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class).setAction(ACTION_OPEN_TODAY).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Redraw when the answer changes (3pm and midnight). RTC, not RTC_WAKEUP: it never wakes the tablet;
     * if the tablet is asleep then, the redraw happens shortly after it wakes up. The provider's hourly
     * update (widget_today_info.xml) is the safety net.
     */
    private static void scheduleNextChange(Context context, LocalDateTime now) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        long at = LunchWidgetData.nextChange(now).plusMinutes(1).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        // A 10-minute window: inexact (no special permission), but not deferred by hours like plain set().
        alarms.setWindow(AlarmManager.RTC, at, 10 * 60 * 1000L, refreshIntent(context));
    }

    private static PendingIntent refreshIntent(Context context) {
        Intent intent = new Intent(context, TodayLunchWidget.class).setAction(ACTION_REFRESH);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
