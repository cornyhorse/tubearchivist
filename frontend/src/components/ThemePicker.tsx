import updateUserConfig from '../api/actions/updateUserConfig';
import { applyTheme, THEMES, ThemeSlug } from '../configuration/theme/theme';
import { useUserConfigStore } from '../stores/UserConfigStore';

/** the themes as a list of choices; the choice applies at once and is saved to the user's settings */
const ThemePicker = () => {
  const { userConfig, setUserConfig } = useUserConfigStore();
  const current = userConfig.stylesheet;

  const choose = async (slug: ThemeSlug) => {
    applyTheme(slug);
    setUserConfig({ ...userConfig, stylesheet: slug });
    const response = await updateUserConfig({ stylesheet: slug });
    if (response.data) {
      setUserConfig(response.data);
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
