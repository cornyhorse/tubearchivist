import updateUserConfig from '../api/actions/updateUserConfig';
import { applyTheme, THEMES, ThemeSlug } from '../configuration/theme/theme';
import attempt from '../functions/attempt';
import { useUserConfigStore } from '../stores/UserConfigStore';

/** the themes as a list of choices; the choice applies at once and is saved to the user's settings */
const ThemePicker = () => {
  const { userConfig, setUserConfig } = useUserConfigStore();
  const current = userConfig.stylesheet;

  const choose = async (slug: ThemeSlug) => {
    applyTheme(slug);
    setUserConfig({ ...userConfig, stylesheet: slug });
    const saved = await attempt(async () => {
      const { data } = await updateUserConfig({ stylesheet: slug });
      if (data) setUserConfig(data);
    });
    if (!saved) {
      applyTheme(current as ThemeSlug);
      setUserConfig({ ...useUserConfigStore.getState().userConfig, stylesheet: current });
    }
  };

  return (
    <div className="theme-options" role="group" aria-label="Theme">
      {THEMES.map(theme => (
        <button
          key={theme.slug}
          type="button"
          aria-pressed={current === theme.slug}
          className="theme-option"
          onClick={() => choose(theme.slug)}
        >
          {theme.label}
        </button>
      ))}
    </div>
  );
};

export default ThemePicker;
