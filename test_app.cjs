const fs = require('fs');
let code = fs.readFileSync('src/App.tsx', 'utf8');
if (code.includes('const handleClosePreview = useCallback(() => {')) {
    console.log('found it');
} else {
    console.log('not found');
}
