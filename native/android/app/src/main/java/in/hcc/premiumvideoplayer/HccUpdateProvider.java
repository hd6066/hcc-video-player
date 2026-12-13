package in.hcc.premiumvideoplayer;

import androidx.core.content.FileProvider;

/** Separate FileProvider so the in-app updater never touches Capacitor's own provider configuration. */
public class HccUpdateProvider extends FileProvider {}
