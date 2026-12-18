module.exports = {
    darkMode: 'class',
    content: ['./index.html', './js/**/*.js', './assets/*.html', './assets/ddas-plus/**/*.html'],
    theme: {
        extend: {
            colors: {
                primary: '#58b7ec',
                'background-light': '#f6f8fa',
                'background-dark': '#151b23',
                'surface-dark': '#242d39',
                'sidebar-dark': '#10151b',
                'border-dark': '#384453',
                'text-secondary': '#b6c0cc'
            },
            fontFamily: {display: ['Inter', 'sans-serif']},
            borderRadius: {DEFAULT: '0.25rem', lg: '0.5rem', xl: '0.75rem', full: '9999px'}
        }
    },
    plugins: [require('@tailwindcss/forms'), require('@tailwindcss/container-queries')]
};
